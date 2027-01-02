<template>
  <q-page :class="[ $q.dark.isActive ? 'wallet-page-dark' : 'wallet-page-light', { 'payment-controller': paymentOnly } ]">
    <template v-if="!paymentOnly">
    <!-- Header -->
    <q-toolbar class="wallet-toolbar">

      <button
        type="button"
        class="app-logo-button"
        :aria-label="updateStore.stage ? $t('Update available. Open update details.') : $t('About BuhoGO')"
        @click="onAppLogoClick"
      >
        <q-avatar square size="30px">
          <img ref="appLogo" src="buho_logo.svg" alt="" class="app-logo" :class="{ 'app-logo--launching': launching }">
        </q-avatar>
        <!-- A status, not a count: a quiet dot while an update waits. -->
        <transition name="update-dot">
          <span v-if="updateStore.stage" class="app-logo-update-dot" aria-hidden="true"></span>
        </transition>
      </button>

      <BackupShortcut />

      <!-- NFC-ready badge. Only shown on a device where NFC is actually
           available + enabled, so it honestly signals "tap a Bolt Card / NFC
           tag here". Tap it for a one-line explainer. -->
      <button
        v-if="nfcReady"
        type="button"
        class="nfc-badge wallet-toolbar-status"
        :class="$q.dark.isActive ? 'nfc-badge-dark' : 'nfc-badge-light'"
        @click="onNfcBadge"
        aria-label="NFC ready"
      >
        <Icon icon="tabler:nfc" width="14" height="14" />
        <span>NFC</span>
      </button>

      <!-- Pending Bitcoin Deposits Chip (in header) -->
      <transition name="btc-banner-fade">
        <q-chip
          v-if="isSparkWallet && depositsForChip.length > 0"
          clickable
          dense
          :ripple="false"
          class="btc-chip wallet-toolbar-status"
          :class="$q.dark.isActive ? 'btc-chip-dark' : 'btc-chip-light'"
          @click="openReceiveModalBitcoin"
        >
          <Icon icon="tabler:currency-bitcoin" width="20" height="20" class="q-mr-xs" />
          {{ $t(bitcoinDepositStatus) }}
        </q-chip>
      </transition>

      <q-space/>
      <!-- The map keeps its own toolbar spot; everything else lives behind
           the menu trigger as doors (settings, security, profile, spend,
           address book, about). The bucket pill rides the trigger so new money
           stays visible from home. -->
      <q-btn
        flat
        dense
        class="float-right q-mr-xs"
        :class="$q.dark.isActive ? 'modern-menu-btn-dark' : 'modern-menu-btn-light'"
        @click="$router.push('/map')"
        aria-label="Bitcoin Map"
      >
        <Icon icon="tabler:map" width="21" height="21" class="header-icon" />
      </q-btn>
      <q-btn
        flat
        dense
        class="float-right"
        :class="$q.dark.isActive ? 'modern-menu-btn-dark' : 'modern-menu-btn-light'"
        :aria-label="menuButtonLabel"
        :aria-expanded="showMenu ? 'true' : 'false'"
        @click="showMenu = true"
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M10 6h10M10 12h10M10 18h10M7 9l-3 3 3 3" />
        </svg>
        <span
          v-if="socialBucketStore.hasUnseenPayments"
          class="profile-money-pill"
          aria-hidden="true"
        >{{ bucketPaymentBadge }}</span>
      </q-btn>
    </q-toolbar>

    <!-- Android offers a copied destination once until the clipboard changes.
         Send opens the same confirmation flow as an explicit paste. -->
    <ClipboardSuggestion :busy="clipboardResolving" @use="useClipboardDestination" />

    <!-- Backup Reminder Banner -->
    <!-- Paused: the persistent keyring is the home backup entry point.
    <BackupBanner
      :visible="walletStore.shouldPromptBackup && (walletStore.isActiveWalletSpark || walletStore.isActiveWalletArkade)"
      @backup="goToBackup"
      @dismiss="walletStore.dismissBackupPrompt()"
    />
    -->

    <!--
      The launch: the first home screen of a session starts as the launch
      frame (the mark, centred) and carries the mark into the toolbar once the
      saved wallets are in, breathing while it waits (LaunchMark.vue). Until
      then nothing is drawn beneath it; after, the home screen below never
      shows a figure it does not know: an unloaded balance pulses in place.
    -->
    <LaunchMark
      v-if="launching"
      :ready="!showLoadingScreen"
      :target="() => $refs.appLogo"
      @done="launching = false"
    />

    <!-- Main Content -->
    <div v-if="!showLoadingScreen" class="main-content" :class="{ 'main-content--waiting': somethingWaits, 'main-content--arriving': launching }">
      <!-- The active wallet's name, for every wallet type; opens the switcher. -->
      <q-chip
        v-if="activeWallet"
        clickable
        outline
        :ripple="false"
        class="wallet-chip"
        :class="$q.dark.isActive ? 'wallet-chip-dark' : 'wallet-chip-light'"
        data-audit="wallet-switcher"
        aria-haspopup="dialog"
        :aria-label="`${$t('Switch Wallet')}, ${walletDisplayName}`"
        @click="openWalletManagement"
      >
        <!-- Spark mark -->
        <WalletBrandMark v-if="activeWallet.type === 'spark'" type="spark" :size="12" color="currentColor" class="wallet-chip-icon" />
        <!-- NWC Logo -->
        <svg v-else-if="activeWallet.type === 'nwc'" width="12" height="12" viewBox="0 0 257 256" fill="none" xmlns="http://www.w3.org/2000/svg" class="wallet-chip-icon">
          <path d="M110.938 31.0639C100.704 20.8691 84.0846 20.9782 73.8873 31.2091L7.91341 97.4141C-2.28517 107.646 -2.15541 123.974 8.07554 134.17L116.246 242.34C126.479 252.534 143.066 252.449 153.263 242.218L185.415 210.066C176.038 219.443 168.322 212.701 159.178 203.595L141.244 185.662C127.63 191.051 111.718 188.374 100.688 177.365L87.0221 163.699C86.5623 163.243 86.2075 162.767 85.9582 162.17C85.7089 161.572 85.5803 160.931 85.5797 160.284C85.5792 159.637 85.7067 158.995 85.955 158.398C86.2033 157.8 86.5923 157.293 87.0513 156.837L94.7848 149.103L77.9497 132.268C75.3144 129.638 74.8841 125.391 77.2407 122.522C79.9345 119.228 84.8188 119.053 87.7741 122.002L104.837 139.051L116.394 127.494L99.5187 110.661C96.8822 108.03 96.4531 103.784 98.8298 100.895C99.4602 100.128 100.244 99.5006 101.131 99.0542C102.019 98.6077 102.989 98.3518 103.981 98.3028C104.973 98.2538 105.964 98.4129 106.891 98.7697C107.818 99.1266 108.66 99.6733 109.363 100.375L126.495 117.393L133.755 110.132C134.211 109.673 134.66 109.259 135.258 109.01C135.855 108.761 136.496 108.632 137.144 108.632C137.791 108.631 138.432 108.758 139.03 109.006C139.628 109.254 140.171 109.618 140.628 110.077L154.316 123.738C165.208 134.609 168.056 150.431 162.964 163.943L180.901 181.88C190.045 190.985 197.696 197.785 207.074 188.408L247.645 147.836C237.893 157.588 229.881 150.075 220.244 140.446L110.938 31.0639Z" fill="currentColor"/>
          <path d="M187.641 13.0273L153.153 47.4873L229.781 124.116C237.116 131.419 243.491 137.239 250.565 134.417C254.654 132.787 257.461 128.351 255.894 124.238C219.227 28.0253 219.212 28.0238 214.348 17.507C209.484 6.99014 195.804 4.76016 187.641 13.0273Z" fill="currentColor"/>
        </svg>
        <!-- LNbits Logo -->
        <svg v-else-if="activeWallet.type === 'lnbits'" width="10" height="12" viewBox="0 0 502 902" fill="none" xmlns="http://www.w3.org/2000/svg" class="wallet-chip-icon">
          <path d="M158.566 493.857L1 901L450.49 355.202H264.831L501.791 1H187.881L36.4218 493.857H158.566Z" fill="currentColor"/>
        </svg>
        <!-- Arkade brand mark -->
        <ArkadeLogo v-else-if="activeWallet.type === 'arkade'" variant="mark" :size="14" class="wallet-chip-icon" />
        <!-- Default wallet icon -->
        <Icon v-else icon="tabler:wallet" width="12" height="12" class="wallet-chip-icon" />
        {{ walletDisplayName }}
        <Icon icon="tabler:chevron-down" width="10" height="10" class="wallet-chip-disclosure" />
      </q-chip>

      <!-- Subtle background-maintenance indicator (Arkade VTXO renew/recover) -->
      <div
        v-if="walletStore.arkadeMaintaining && walletStore.isActiveWalletArkade"
        class="arkade-maintenance"
      >
        <q-spinner-dots size="14px" />
        <span>{{ $t('Updating your wallet…') }}</span>
      </div>

      <!-- Balance Display -->
      <div class="balance-section">
        <!--
          Tap-to-cycle: Bitcoin → Fiat → Hidden → Bitcoin. One-thumb
          UX that lets the user roll between the two unit views
          they actually toggle AND a privacy peek without ever
          opening Settings. The Hide Balance Quick Toggle and this
          tap path share the same `walletStore.balanceHidden`
          field, so flipping it from either surface keeps them in
          sync.
        -->
        <div
          v-balance-updating="balanceUpdating"
          class="balance-container"
          :class="{ 'switching': isSwitchingCurrency }"
          @click="cycleBalanceDisplay"
        >
          <div class="balance-amount">
            <div class="amount-display">
              <span
                v-if="walletStore.balanceHidden"
                class="amount-number amount-number-hidden"
                :class="$q.dark.isActive ? 'amount-number-dark' : 'amount-number-light'"
                :aria-label="$t('Balance hidden')"
              >••••</span>
              <!-- An NWC connection that may not read the balance: a calm
                   dash, not a placeholder waiting for a figure that never comes. -->
              <span
                v-else-if="!activeWalletSharesBalance"
                class="amount-number amount-number-hidden"
                :class="$q.dark.isActive ? 'amount-number-dark' : 'amount-number-light'"
                :title="$t('This connection does not share the balance')"
                :aria-label="$t('This connection does not share the balance')"
              >–</span>
              <!-- Nothing known for this wallet yet: a placeholder, never a
                   0 that reads as an empty wallet (#293). -->
              <span
                v-else-if="activeBalanceState && !activeBalanceState.known"
                class="amount-number"
                :class="$q.dark.isActive ? 'amount-number-dark' : 'amount-number-light'"
                :aria-label="$t('Balance not loaded yet')"
              ><span class="balance-placeholder" aria-hidden="true" /></span>
              <!-- No rate for the chosen currency: never a 0,00 that reads
                   as an empty wallet. -->
              <span
                v-else-if="fiatRateMissing"
                class="amount-number"
                :class="$q.dark.isActive ? 'amount-number-dark' : 'amount-number-light'"
                :title="$t('Fiat rates unavailable')"
                :aria-label="$t('Fiat rates unavailable')"
              >{{ balancePrefix }}--{{ balanceSuffix }}</span>
              <NumberFlow
                v-else
                :key="walletStore.activeWalletId"
                :value="balanceNumericValue"
                :format="balanceNumberFormat"
                :prefix="balancePrefix"
                :suffix="balanceSuffix"
                class="amount-number"
                :class="[$q.dark.isActive ? 'amount-number-dark' : 'amount-number-light', { 'balance-stale': activeBalanceOutdated }]"
                :title="activeBalanceOutdated ? $t('Last known balance, not current') : null"
                :spin-timing="{ duration: 750, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }"
                :transform-timing="{ duration: 750, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }"
              />
            </div>
          </div>
          <transition name="secondary-fade" mode="out-in">
            <div :key="currentDisplayMode" class="balance-secondary"
                 :class="$q.dark.isActive ? 'balance-secondary-dark' : 'balance-secondary-light'">
              <span v-if="walletStore.balanceHidden" class="secondary-amount-display">
                <span class="secondary-value">••••</span>
              </span>
              <!-- Permanent, not loading: said once, in words, under the dash. -->
              <span v-else-if="!activeWalletSharesBalance" class="secondary-amount-display">
                <span class="secondary-value">{{ $t('Balance not shared') }}</span>
              </span>
              <span v-else-if="secondaryValue" class="secondary-amount-display">
                <span class="secondary-value">{{ secondaryValue }}</span>
              </span>
              <span v-else class="loading-secondary">&nbsp;</span>
            </div>
          </transition>
        </div>

        <!--
          Funds the wallet holds but cannot spend yet. Without this line a
          send that leaves change below the dust threshold makes the balance
          read as empty, and the remainder looks lost until a recovery pass
          reclaims it. Only rendered when there is something to explain.
        -->
        <div
          v-if="unspendableSats > 0 && !walletStore.balanceHidden"
          class="balance-unspendable"
          :class="$q.dark.isActive ? 'balance-secondary-dark' : 'balance-secondary-light'"
        >
          <Icon icon="tabler:progress-check" width="13" height="13" />
          <span>{{ unspendableLabel }}</span>
        </div>

        <!-- Why Spark cannot be reached, in one quiet line (#381). Never a
             card, and never the emergency exit on Home. -->
        <!-- The wallet in view has an emergency exit under way: sending
             from it is off, said before a payment is started. -->
        <ExitStatusLine v-if="!walletStore.isKioskRestricted" :wallet-id="walletStore.activeWalletId" />
        <SparkStatusLine
          v-if="walletStore.isActiveWalletSpark && !walletStore.isKioskRestricted"
          :wallet-id="walletStore.activeWalletId"
        />
        <MovedFundsLine
          v-if="walletStore.isActiveWalletSpark && !walletStore.isKioskRestricted"
          :wallet-id="walletStore.activeWalletId"
        />
        <AutoTransferStatusLine v-if="!walletStore.isKioskRestricted" />
      </div>

      <LatestTransactionCard
        :key="latestTransactionState.walletId"
        :phase="latestTransactionState.phase"
        :receipt-key="latestTransactionState.receipt ? `${latestTransactionState.walletId}:${latestTransactionState.receipt.sequence}` : ''"
        :arrival-key="latestTransactionState.arrivalKey"
        :transaction-key="lastTransaction ? `${latestTransactionState.walletId}:${lastTransaction.type}:${lastTransaction.id}` : ''"
        :contact="lastTxContact"
        :avatar-picture="lastTxAvatarPicture"
        :avatar-address="lastTxAvatarAddress"
        :badge="lastTxBadge"
        :heading="lastTxHeading"
        :time="lastTxTimeAgo"
        :amount="lastPreviewAmount"
        :fiat="lastPreviewFiat"
        @open-history="openTransactionHistory"
        @retry="retryLastTransaction"
      />
    </div>

    <!-- Bottom Action Buttons -->
    <div class="bottom-actions">
      <!-- What waits for the user (a contact's request, a voucher), in words. -->
      <WaitingForYou @redeem-voucher="redeemVoucher" />
      <div class="action-buttons">
        <q-btn
          class="action-btn action-btn-receive"
          data-audit="fab-receive"
          @click="openReceive"
          no-caps
          unelevated
          :aria-label="$t('Receive payment')"
        >
          <Icon icon="tabler:qrcode" width="20" height="20" />
          <span class="btn-text">{{ $t('Receive') }}</span>
        </q-btn>
        <q-btn
          class="action-btn action-btn-send"
          data-audit="fab-send"
          @click="openSend"
          no-caps
          unelevated
          :aria-label="$t('Send payment')"
        >
          <Icon icon="tabler:scan" width="20" height="20" />
          <span class="btn-text">{{ $t('Send') }}</span>
        </q-btn>
      </div>
    </div>

    <!-- Receive Modal -->
    <ReceiveModal
      ref="receiveModal"
      v-model="showReceiveModal"
      :vouchers="withdrawVouchersStore.active"
      :total-voucher-sats="withdrawVouchersStore.activeTotalSats"
      @invoice-created="onReceiveInvoiceCreated"
      @bitcoin-deposits-updated="handleBitcoinDepositsUpdated"
      @scan-withdraw="handleScanWithdraw"
      :voucher-checking="withdrawVouchersStore.checking"
      :voucher-display-sats="withdrawVouchersStore.displaySats"
      @open-vouchers="openVouchers"
      @redeem-voucher="redeemVoucherFromReceive"
      @remove-voucher="removeVoucher"
      @request-money="handleRequestMoney"
      @open-requests="showReceiveModal = false; $router.push('/requests')"
    />

    <!-- Request from a contact, started on Receive -->
    <RequestMoneyFlow v-model="showRequestMoney" :initial-sats="requestMoneySats" />

    <!-- Send Modal -->
    <SendModal
      ref="sendModal"
      v-model="showSendModal"
      :resolving="sendResolving"
      :resolve-error="sendResolveError"
      :resolve-error-source="sendResolveSource"
      @update:resolve-error="sendResolveError = $event"
      @payment-detected="onPaymentDetected"
      @open-batch-send="showBatchSend = true"
    />

    <!-- Redeem scanner — the Receive modal's "Redeem" button opens the
         scan surface directly (never a screen titled "Send"). Headline-free
         per design direction; the bottom prompt carries the redeem context.
         The decoded code routes through the canonical dispatcher, which
         lands LNURL-withdraw on the redeem sheet. -->
    <QrScanSheet
      v-model="showRedeemScanner"
      :prompt="$t('Scan the withdraw QR code')"
      @scanned="onRedeemScanned"
    />

    <!-- One-time PIN Migration Dialog (for existing users updating from PIN to device key) -->
    <q-dialog v-model="showMigrationDialog" persistent :class="$q.dark.isActive ? 'dialog_dark' : 'dialog_light'">
      <q-card class="dialog-card" :class="$q.dark.isActive ? 'card_dark_style' : 'card_light_style'" style="max-width: 400px;">
        <q-card-section>
          <div class="dialog-title" :class="$q.dark.isActive ? 'dialog_title_dark' : 'dialog_title_light'">
            {{ $t('Security upgrade') }}
          </div>
        </q-card-section>
        <q-card-section>
          <p :class="$q.dark.isActive ? 'text-grey-4' : 'text-grey-7'" style="font-size: 14px; margin-bottom: 16px;">
            {{ $t('We\'ve replaced the in-app PIN with biometric security. Enter your PIN one last time to complete the upgrade.') }}
          </p>
          <q-input
            v-model="migrationPin"
            type="password"
            :placeholder="$t('Your 6-digit PIN')"
            maxlength="6"
            mask="######"
            :class="$q.dark.isActive ? 'search_bg' : 'search_light'"
            borderless
            input-class="q-px-md text-center"
            dense
            autofocus
            :error="!!migrationError"
            :error-message="migrationError"
            @keyup.enter="handleMigration"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            no-caps
            :label="$t('Unlock')"
            :loading="isMigrating"
            :disable="!migrationPin || migrationPin.length < 6"
            @click="handleMigration"
            class="dialog_add_btn_dark"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Wallet Switcher Dialog -->
    <WalletSwitcherSheet
      v-model="showWalletSwitcher"
      @switch="switchToWallet"
      @transfer="openTransferModal"
      @manage="goToSettings"
    />

    <!-- Internal Transfer Modal -->
    <InternalTransferModal
      v-model="showTransferModal"
      @transfer-complete="onTransferComplete"
    />

    <!-- Full-screen menu: settings / profile / spend / address book / share / about -->
    <MenuOverlay v-model="showMenu" @share-app="showShareApp = true" />
    <ShareAppSheet v-model="showShareApp" />

    <!-- Batch Send Modal -->
    <BatchSendModal
      v-model="showBatchSend"
      @batch-completed="handleBatchCompleted"
    />

    </template>
    <!-- Shared confirmation sheet — used for both send (Lightning Address /
         LNURL-Pay / invoice / Spark) and redeem (LNURL-Withdraw) flows.
         Same component, different verb. Bitcoin on-chain still uses the
         dialog below pending its own pass. -->
    <PaymentConfirmSheet
      ref="sendSheetRef"
      v-model="showSendSheet"
      :payment="contextualPaymentSheet"
      :contextual="paymentOnly"
      :preparing="paymentOnly && preparationState === 'preparing'"
      :preparation-error="preparationError"
      :preparation-retryable="preparationRetryable"
      :preparation-slow="preparationSlow"
      :preferred-wallet-id="paymentOnly ? paymentPreferences.preferredWalletId : null"
      :wallet-can-pay="paymentSheetWalletCanPay"
      :wallet-hint="paymentSheetWalletHint"
      :wallet-hint-action="paymentSheetWalletHintAction"
      :wallet-notice="paymentSheetWalletNotice"
      :wallet-retryable="sendingWalletRetryable"
      :wallet-retrying="walletReconnecting"
      :paying-wallets="payingWalletEntries"
      :use-all="sendUseAll"
      :sending-wallet-id="sendingWalletId"
      :is-sending="isSendingPayment"
      :status-message="nwcSendWaiting ? $t('Waiting for your wallet app…') : ''"
      :is-complete="sendDidSucceed"
      :commit-gate="sendSheetCommitGate && !verifyingPayment"
      :takeover="brantaTampered"
      :title="paymentIntent?.context === 'kiosk-withdraw' ? $t('Withdraw') : ''"
      :extras-have-total="isSparkL1Payment"
      @amount-changed="sendSheetAmountSats = $event"
      @update:sending-wallet-id="onSendingWalletChange"
      @retry-preparation="prepareContextualPayment"
      @retry-wallet="retrySendingWallet"
      @wallet-hint-action="openSendingWalletExit"
      @use-all="onUseAll"
      @refund-pick="onRefundPick"
      @confirm="onSendSheetConfirm"
      @cancel="onSendSheetCancel"
      @takeover-cancel="onSendSheetCancel"
    >
      <!-- Branta found the code changed: the payment stops here. -->
      <template #takeover>
        <BrantaChangedCode v-if="brantaTampered" @close="onSendSheetCancel" />
      </template>
      <!-- Spark on-chain rides the shared sheet with the L1 fee machinery
           in the extras slot: balance + Use all, per-speed SDK fee quote,
           and the breakdown. The panel's gate blocks the slide until a
           quote is selected and the total fits the balance. Balance and
           quote belong to the wallet that pays, not necessarily the active one. -->
      <template v-if="isSparkL1Payment || paymentIntent?.context === 'kiosk-withdraw'" #extras>
        <OnchainFeePanel
          v-if="isSparkL1Payment"
          :amount-sats="sendSheetAmountSats"
          :address="l1DestinationAddress"
          :available-balance="sendingWalletBalance ?? 0"
          :dust-limit-sats="paymentSheetProps?.amount?.minSats || 0"
          :amount-fixed="paymentSheetProps?.amount?.mode === 'fixed'"
          :wallet-id="payerWalletId"
          :disabled="isSendingPayment"
          @update:fee="l1Fee = $event"
          @use-max="$refs.sendSheetRef?.setAmountSats($event)"
        />
        <div v-else-if="paymentSheetProps?.amount?.mode !== 'fixed'" class="kiosk-withdraw-max">
          <q-btn v-if="kioskWithdrawalMax !== null" flat no-caps :label="$t('Max after fees')" :disable="isSendingPayment" @click="applyKioskWithdrawalMax" />
          <p>{{ kioskWithdrawalMax !== null ? $t('The fee allowance stays in your wallet. Review the final amount before sending.') : $t('This wallet cannot guarantee a full-balance withdrawal. Leave room for fees.') }}</p>
        </div>
      </template>
    </PaymentConfirmSheet>

    <PaymentConfirmSheet
      ref="withdrawSheetRef"
      v-model="showWithdrawSheet"
      :payment="withdrawSheetProps"
      verb="redeem"
      :is-sending="withdrawSheetIsBusy"
      :status-message="withdrawSheetStatus"
      :commit-gate="!withdrawUnavailableMessage"
      :takeover="withdrawPinActive || withdrawCardLocked"
      :takeover-title="withdrawCardLocked ? '' : $t('Card PIN')"
      :takeover-locked="withdrawPinChecking"
      @confirm="onWithdrawSheetConfirm"
      @cancel="onWithdrawSheetCancel"
      @takeover-cancel="onWithdrawTakeoverCancel"
    >
      <!-- The card's PIN, and a locked card, in the sheet itself: the card
           and the amount stay on screen (LUD-XX pinLimit). -->
      <template #takeover>
        <WithdrawAuthorization
          ref="withdrawAuthorization"
          :destination="walletDisplayName ? $t('Into {wallet}', { wallet: walletDisplayName }) : ''"
          @update:active="withdrawPinActive = $event"
          @update:checking="withdrawPinChecking = $event"
        />
        <div v-if="withdrawCardLocked" class="withdraw-card-result" role="status">
          <CardFace locked :host="withdrawSheetProps?.card?.host" />
          <h3>{{ $t('Card locked') }}</h3>
          <p>{{ $t("Too many wrong PINs. The card's issuer can unlock it.") }}</p>
          <button type="button" class="withdraw-card-done" @click="onWithdrawSheetCancel">{{ $t('Done') }}</button>
        </div>
      </template>
      <template v-if="!withdrawSheetProps?.card" #extras>
        <p v-if="walletDisplayName" class="withdraw-review-context">
          {{ $t('Receiving wallet: {wallet}', { wallet: walletDisplayName }) }}
        </p>
        <p v-if="withdrawUnavailableMessage" class="withdraw-review-context" role="status">
          {{ withdrawUnavailableMessage }}
        </p>
      </template>
    </PaymentConfirmSheet>

    <!-- LNURL-Withdraw Success Screen -->
    <PaymentConfirmation
      v-model="showWithdrawSuccess"
      :amount="withdrawConfirmedAmount"
      :fiat-amount="withdrawConfirmedFiat"
      :description="withdrawSuccessNote"
      :label="$t('Bitcoin received')"
      @closed="onWithdrawSuccessClosed"
    />


    <!--
      Send Success Screen.
      Separate v-model from the withdraw success so the two surfaces
      stay independent — a send completing and a withdraw landing
      should never share lifecycle. The Save Contact button only
      shows for new recipients (savable address not already in the
      address book); tapping it opens the save-contact dialog.
    -->
    <PaymentConfirmation
      v-model="showSendSuccess"
      :amount="sendSuccessAmount"
      :fiat-amount="sendSuccessFiat"
      :recipient="sendSuccessRecipient"
      :verified-recipient="sendSuccessVerified"
      :label="sendSuccessLabel"
      :pending="sendSuccessPending"
      :paying-wallet="sendSuccessWallet"
      :has-receipt="!!sendFollowup?.transactionId && !sendSuccessPending"
      @view-payment="viewSentPayment"
      :fee-sats="sendSuccessFeeSats"
      :show-save-contact="sendSuccessShowSaveContact"
      :success-action="sendSuccessAction"
      :delivery-status="sendDeliveryStatus"
      @closed="onSendSuccessClosed"
      @hidden="onSendFollowupHidden"
      @save-contact-clicked="onSendSaveContactClicked"
    />

    <DefaultPaymentWalletDialog
      v-if="paymentOnly"
      :model-value="showDefaultWalletPrompt"
      :wallet-name="defaultWalletCandidate?.name || ''"
      :wallet-type="defaultWalletCandidate?.type || ''"
      :error="walletPreferenceError"
      @accept="savePaymentWalletPreference(defaultWalletCandidate.id)"
      @dismiss="dismissDefaultWalletPrompt"
      @later="postponeDefaultWalletPrompt"
      @hidden="returnAfterPayment"
    />

    <!-- LUD-04 (LNURL-auth) identity dialog. Mounted at the wallet page
         level so deep-link, QR scan, and pasted-input flows all funnel
         into the same confirm → sign → submit → record pipeline. -->
    <IdentityAuthDialog
      v-model="showIdentityAuthDialog"
      :challenge="identityAuthChallenge"
    />

    <!-- Save Contact Dialog -->
    <q-dialog v-model="showSaveContactDialog" persistent class="save-contact-dialog" @hide="onSendFollowupHidden">
      <q-card class="save-contact-card" :class="$q.dark.isActive ? 'card_dark_style' : 'card_light_style'">
        <q-card-section class="save-contact-header" :class="$q.dark.isActive ? 'dialog_header_dark' : 'dialog_header_light'">
          <div :class="$q.dark.isActive ? 'dialog_title_dark' : 'dialog_title_light'">
            {{ $t('Save to Contacts?') }}
          </div>
          <q-btn
            flat
            round
            dense
            @click="closeSaveContactDialog"
            :class="$q.dark.isActive ? 'close_btn_dark' : 'close_btn_light'"
          >
            <Icon icon="tabler:x" width="20" height="20" />
          </q-btn>
        </q-card-section>

        <q-card-section class="save-contact-content">
          <q-input
            v-model="saveContactData.name"
            outlined
            :label="$t('Name')"
            :placeholder="$t('Enter a name for this contact')"
            :class="$q.dark.isActive ? 'save-input-dark' : 'save-input-light'"
            autofocus
          />

          <q-input
            v-model="saveContactData.notes"
            outlined
            :label="$t('Notes')"
            :placeholder="$t('Optional notes')"
            type="textarea"
            rows="2"
            class="q-mt-sm"
            :class="$q.dark.isActive ? 'save-input-dark' : 'save-input-light'"
            maxlength="200"
          />
        </q-card-section>

        <q-card-actions align="right" class="save-contact-actions" :class="$q.dark.isActive ? 'actions-dark' : 'actions-light'">
          <q-btn
            flat
            :label="$t('Skip')"
            @click="closeSaveContactDialog"
            :class="$q.dark.isActive ? 'text-grey-4' : 'text-grey-7'"
          />
          <q-btn
            flat
            :label="$t('Save')"
            @click="saveRecipientAsContact"
            class="save-btn"
            :disable="!saveContactData.name?.trim()"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>

<script>
import { logSupport } from '../services/supportLog.js';
import { boundedPaymentMax } from '../utils/paymentMax.js';
import { offerAddressRequest } from '../services/addressRequestIntake.js';
import { assertPaymentInput } from '../utils/lud23.js';
import { withdrawInfo, withdrawRecipient, isCardRequest, isCardLink, withdrawLinkHost } from '../utils/lnurlWithdraw.js';
import { fetchLnurlRequest, safeWithdrawError } from '../services/lnurlWithdraw.js';
import {LightningPaymentService, resolveLUD17URL} from '../utils/lightning.js';
import {resolveSuccessAction} from '../utils/successAction.js';
import {pollVerify} from '../utils/lnurlVerify.js';
import {lnurlFetch} from '../utils/lnurlHttp.js';
import { buildPaymentError, classifyTransportFailure, ownWordsError, unreachableReason } from '../utils/userErrors.js';
import { capabilitiesOf, openSendFactsOf, readInvoice } from '../utils/nwcWallet.js';
import { describeSend } from '../utils/openSends.js';
import { bitcoinDustLimit } from '../utils/bitcoinDust.js';
import { USE_ALL, capToRecipient, useAllByQuote, useAllKeepingAllowance, useAllPlan } from '../utils/useAll.js';
import { diagnoseConnection } from '../utils/connectivity.js';
import { counterpartyError, isCounterpartyError, keepOrigin } from '../utils/errorOrigin.js';
import { PAY_REQUEST_ERROR, fetchAddressPayRequest, fetchPayRequest, lightningAddressUrl, payoutCeilingSats, readPayRequest, requestPayInvoice } from '../utils/lnurlPay.js';
import {parsePayRequestMetadata, payRequestDescription, serviceTitle, normalizeServiceImage, serviceIdentity} from '../utils/lnurlMetadata.js';
import {isLightningInvoice as isLightningInvoiceShared, isLightningAddress as isLightningAddressShared, stripWrapperScheme, nativeRailsFromBip21, canonicalLnurl, lnurlDomain, lnurlToUrl, onchainAddressType} from '../utils/addressUtils.js';
// One rule for "what is this string", shared with the Send field and the
// home clipboard strip, so resolving from Home can't disagree with the sheet.
import {classifyDestination, normalizeDestination, silentPaymentInstead} from '../utils/clipboardSuggestion.js';
import {classifyIdentifier} from '../utils/nostrLookup.js';
import { AMOUNTLESS_INVOICE, canWalletPay, isPaidOnchain, walletSwitchHint } from '../utils/walletCapabilities.js';
import {
  APP_MAX_PAYMENT_SATS,
  PAYING_REASON,
  listPayingWallets,
  pickDefaultPayingWallet,
  knownFeeReserveSats,
  payingWalletHint,
  unquotedFeeLimitSats,
  FEE_LIMIT_HOLDER,
  feeLimitHolder,
} from '../utils/payingWallets.js';
import {
  decodeSparkDestination,
  sparkInvoiceProblem,
  identityPublicKeyFromSparkAddress,
} from '../utils/sparkPayment.js';
import {zapInfoFromTx} from '../utils/zaps.js';
import { activityTitle, isDirectDestination, followupLocation, isRawPaymentIdentifier, paymentFollowup } from '../utils/paymentDestination.js';
import {getTxMessage} from '../utils/txMessage.js';
import {zapperDisplayName, zapperPicture} from '../services/zapperProfiles.js';
import {NOSTRICH_HEAD_ICON} from '../utils/nostrIcon.js';
import { Capacitor } from '@capacitor/core';
import {matchLnAddressService, formatPhoneHandle, recognizePhoneNumber} from '../services/lnAddressServices';
import {matchWalletBrand} from '../services/walletBrands';
import {npubFromLightningAddress, shortenNpub, profileDisplayName, sanitizeImageUrl} from '../services/nostrRecipient';
import {fetchProfile, parseProfileContent, DEFAULT_FETCH_TIMEOUT_MS} from '../utils/nostrFetch.js';
import {resolveNostrLightningTarget} from '../services/nostrPaymentTarget';
import {Invoice} from '@getalby/lightning-tools';
import {parseLightningInvoice} from '../utils/lightningInvoice.js';
import {fiatRatesService} from '../utils/fiatRates.js';
import { approximately, formatAmount, formatFiatAmount, formatMainBalance as formatMainBalanceUtil, fiatAffixes, fiatDecimals } from '../utils/amountFormatting.js';
import {haptics} from '../utils/haptics.js';
import { PAYMENT_FAILED, PAYMENT_LOOKUP_WAIT_MS, PAYMENT_OUTCOME, beforePaymentLeaves, outcomeOfError, outcomeOfResult } from '../utils/paymentOutcome.js';
import {isNfcAvailable} from '../utils/nfc.js';
import NumberFlow from '@number-flow/vue';
import LatestTransactionCard from '../components/LatestTransactionCard.vue';
import { createLatestTransactionPreview } from '../services/latestTransactionPreview.js';
import { readLatestTransactionHistory } from '../services/latestTransactionHistory.js';
import balanceUpdating from '../directives/balanceUpdating.js';
import {createPaymentMonitor, PaymentStatus} from '../utils/paymentMonitor.js';
import PaymentConfirmation from '../components/PaymentConfirmation.vue';
import WithdrawAuthorization from '../components/WithdrawAuthorization.vue';
import CardFace from '../components/CardFace.vue';
import BrantaChangedCode from '../components/BrantaChangedCode.vue';
import LaunchMark from '../components/LaunchMark.vue';
import {claimLaunch} from '../utils/launch.js';
import {useWalletStore} from '../stores/wallet';
import DefaultPaymentWalletDialog from '../components/DefaultPaymentWalletDialog.vue';
import {usePaymentFlowStore} from '../stores/paymentFlow';
import {usePaymentPreferencesStore, settledWalletIds} from '../stores/paymentPreferences';
import {useUpdateStore} from '../stores/update';
import {useAddressBookStore} from '../stores/addressBook';
import {useTransactionMetadataStore} from '../stores/transactionMetadata';
import {normalizeTx} from '../services/txNormalizer.js';
import ReceiveModal from '../components/ReceiveModal.vue';
import RequestMoneyFlow from '../components/chat/RequestMoneyFlow.vue';
import SendModal from '../components/SendModal.vue';
import QrScanSheet from '../components/QrScanSheet.vue';
import {parsePaymentDestination} from '../providers/WalletFactory';
import OnchainFeePanel from '../components/OnchainFeePanel.vue';
import {describeL1WithdrawError} from '../utils/l1WithdrawErrors.js';
import {parseBip21, bip21AmountToSats} from '../utils/bip21.js';
import InternalTransferModal from '../components/InternalTransferModal.vue';
import MenuOverlay from '../components/MenuOverlay.vue';
import ShareAppSheet from '../components/share/ShareAppSheet.vue';
import ArkadeLogo from '../components/ArkadeLogo.vue';
import WalletBrandMark from '../components/WalletBrandMark.vue';
import WalletSwitcherSheet from '../components/wallets/WalletSwitcherSheet.vue';
import PaymentConfirmSheet from '../components/PaymentConfirmSheet.vue';
import { canonicalContactAddress } from '../utils/contactAddress.js';
import WaitingForYou from '../components/WaitingForYou.vue';
import {useWaiting} from '../composables/useWaiting.js';
import BatchSendModal from '../components/BatchSendModal.vue';
import BackupBanner from '../components/BackupBanner.vue';
import BackupShortcut from '../components/BackupShortcut.vue';
import SparkStatusLine from '../components/spark/SparkStatusLine.vue';
import MovedFundsLine from '../components/spark/MovedFundsLine.vue';
import ExitStatusLine from '../components/spark/ExitStatusLine.vue';
import { formatSats, transferCaption, whenText } from '../utils/autoTransferCopy.js';
import AutoTransferStatusLine from '../components/autoTransfer/AutoTransferStatusLine.vue';
import ClipboardSuggestion from '../components/ClipboardSuggestion.vue';
import IdentityAuthDialog from '../components/IdentityAuthDialog.vue';
import {useAutoWithdrawStore} from '../stores/autoWithdraw';
import {useWithdrawVouchersStore} from '../stores/withdrawVouchers';
import {useServiceImagesStore} from '../stores/serviceImages';
import {useIdentityStore} from '../stores/identity';
import {useSocialBucketStore} from '../stores/socialBucket';
import {LUD04_ERROR, parseLud04Input, looksLikeLud04} from '../utils/lud4.js';
import {fingerprintToGradient as identityFingerprintToGradient} from '../utils/identityCrypto.js';
import {
  useBitcoinPreferencesStore,
  BITCOIN_DEPOSIT_POLL_MS
} from '../stores/bitcoinPreferences';
import { useBitcoinDepositsStore } from '../stores/bitcoinDeposits';
import { useMovedFundsStore } from '../stores/movedFunds';
import {MERCHANT_FAILURE, MERCHANT_PROVIDER, SA_RETAIL_SOURCE, describeMerchantFailure, describeTillLookupFailure, isMerchantProviderUrl, isTillAddress, lightningAddressCase, tillMerchant, tillPrefillSats} from '../utils/merchantQR.js';
import {PAYER_ADDRESS_PURPOSE, REFUND_PROBLEM, chosenRefundAddress, payerAddressRule, refundAddressOptions, refundRefusal, sameRefundAddress} from '../utils/refundAddress.js';
import {payerIdentifier} from '../utils/lud18.js';
import {npubCashAddress} from '../utils/npubCashAddress.js';
import {useProfileStore} from '../stores/profile';
import { namesOneOrder, sendsPayoutAmount } from '../utils/payAgain.js';
import {BRANTA_STATUS, brantaAvatar} from '../utils/branta.js';
import {createBrantaReview, brantaVerificationOf, PAYMENT_REVIEW_REQUIRED} from '../services/brantaVerification.js';
import { readCachedTransactions, mergeCachedTransactions } from '../utils/txCache.js';
import { EventBus, PAYMENT_SENT } from '../utils/eventBus.js';
import { whenAppUnlocked } from '../utils/appLock.js';
import { isOpenActionCurrent } from '../services/openActionIntake.js';
import { findShortcutContact } from '../utils/quickAccessPlan.js';
import { usePayContact } from '../composables/usePayContact.js';

/** How long a typed amount rests before the paying wallet is asked for its fee. */
const TYPED_AMOUNT_QUOTE_DELAY_MS = 350;

function emptySaveContactData() {
  return {
    address: '',
    addressType: 'lightning',
    name: '',
    notes: '',
    amountSats: 0,
    // Present only when the payment carried a verified Nostr profile.
    // Keeping it nested makes the manual-contact fallback explicit.
    nostrIdentity: null,
    // Present only for a LUD-11 storeable service (name, identifier, domain).
    service: null,
    // The wallet that sent the payment this contact follows, so the pending
    // link is stamped on that wallet's history (not whichever is active when
    // the user finally taps Save).
    walletId: null,
    // The id an on-chain send is listed under; it has no address to match by.
    transactionId: null,
  };
}

export default {
  name: 'WalletPage',
  props: {
    // Reuse the canonical payment executor without mounting Home or its intake.
    paymentOnly: { type: Boolean, default: false },
    paymentIntent: { type: Object, default: null },
  },
  components: {
    DefaultPaymentWalletDialog,
    WalletBrandMark,
    WalletSwitcherSheet,
    ReceiveModal,
    RequestMoneyFlow,
    SendModal,
    QrScanSheet,
    ArkadeLogo,
    OnchainFeePanel,
    InternalTransferModal,
    MenuOverlay,
    ShareAppSheet,
    WaitingForYou,
    PaymentConfirmSheet,
    BatchSendModal,
    PaymentConfirmation,
    NumberFlow,
    LatestTransactionCard,
    BackupBanner,
    BackupShortcut,
    SparkStatusLine,
    MovedFundsLine,
    ExitStatusLine,
    AutoTransferStatusLine,
    ClipboardSuggestion,
    IdentityAuthDialog,
    WithdrawAuthorization,
    CardFace,
    BrantaChangedCode,
    LaunchMark,
  },
  directives: { balanceUpdating },
  setup(props) {
    const walletStore = useWalletStore();
    const addressBookStore = useAddressBookStore();
    const transactionMetadataStore = useTransactionMetadataStore();
    const bitcoinPrefsStore = useBitcoinPreferencesStore();
    const identityStore = useIdentityStore();
    const updateStore = useUpdateStore();
    const socialBucketStore = useSocialBucketStore();
    const withdrawVouchersStore = useWithdrawVouchersStore();
    const serviceImagesStore = useServiceImagesStore();
    const profileStore = useProfileStore();
    return {
      paymentFlow: usePaymentFlowStore(),
      paymentPreferences: usePaymentPreferencesStore(),
      profileStore,
      // Something waits (a request, a voucher): the Home line shows, and the content makes room.
      somethingWaits: props.paymentOnly ? false : useWaiting().hasAny,
      bitcoinDepositsStore: useBitcoinDepositsStore(),
      movedFundsStore: useMovedFundsStore(),
      serviceImagesStore,
      walletStore,
      addressBookStore,
      transactionMetadataStore,
      bitcoinPrefsStore,
      identityStore,
      socialBucketStore,
      updateStore,
      withdrawVouchersStore,
    };
  },
  data() {
    return {
      // False when another try cannot change the answer (a request that is over).
      preparationRetryable: true,
      preparationState: this.paymentOnly ? 'preparing' : 'idle',
      preparationError: '',
      preparationSlow: false,
      walletPreferenceError: '',
      brantaConfirming: false,
      verifyingPayment: false,
      // Why a send came back for another look (returnToReview); one line on the sheet.
      reviewNotice: '',
      defaultWalletCandidate: null,
      awaitingDefaultWalletPrompt: false,
      showDefaultWalletPrompt: false,
      // True only on a device where NFC is available + enabled — drives the
      // small "NFC ready" badge next to the logo.
      nfcReady: false,

      // Spark tab switching

      // Wallet switcher: per-wallet refresh start time (ms), 0 when idle

      // PIN migration (one-time, for existing users)
      showMigrationDialog: false,
      migrationPin: '',
      migrationError: '',
      isMigrating: false,

      // The controller owns preview state. Keep its normalized transaction
      // available to the existing contact/message/amount presentation.
      lastTransaction: null,
      latestTransactionState: { walletId: null, phase: 'initial', transaction: null, receipt: null, arrivalKey: null },

      showReceiveModal: false,
      showSendModal: false,
      showRedeemScanner: false,
      showRequestMoney: false,
      requestMoneySats: 0,
      // Drives the Send sheet's loading CTA + inline error while we fetch and
      // validate a destination it emitted (before the confirm sheet opens).
      sendResolving: false,
      sendResolveError: '',
      // Who said sendResolveError when it is a service's own words
      // ("Reported by the recipient"); empty when BuhoGO says it.
      sendResolveSource: '',
      // True while a destination taken from the home clipboard strip is
      // resolving with no sheet up: the strip itself shows the wait, and
      // the confirm sheet is the next surface the user sees.
      clipboardResolving: false,
      // Prevent a late voucher check from overwriting a newer receipt.
      withdrawReceiptVersion: 0,
      // One line on the withdraw success screen when the sweep came from a
      // saved voucher: what is left, and where to find it.
      withdrawSuccessNote: '',
      // PaymentConfirmSheet flags. Both paths use the same shared sheet
      // component — the only difference is the `verb` prop (send vs
      // redeem) which switches all the labels, and the payload shape
      // built by the corresponding `*SheetProps` computed below.
      showSendSheet: !!this.paymentOnly,
      showWithdrawSheet: false,
      // A Bolt Card: the sheet is up while the card's service answers, the
      // PIN is being asked in it, or the card came back locked.
      withdrawReading: null,
      withdrawPinActive: false,
      withdrawPinChecking: false,
      withdrawCardLocked: false,
      // Set when a withdraw is initiated from the Receive modal's "Redeem"
      // button, which closes the modal before the scan happens. Carried into
      // the redeem sheet by onPaymentDetected (then cleared), so the amount
      // the user already entered survives the modal handoff.
      pendingWithdrawTargetSats: null,
      // Spark on-chain state: the sheet's live amount (drives the fee
      // panel's per-amount quote) and the panel's selected quote (the
      // commit gate + the withdrawToL1 parameters).
      sendSheetAmountSats: 0,
      l1Fee: null,
      // "Pay with": the wallet that pays the payment on screen. null means no
      // choice was made, which is the active wallet - the pipeline's behaviour
      // before the field existed. Set when a payment is detected (a caller's
      // pick, else the default pick) and changed only by the field; it never
      // changes which wallet is active.
      sendingWalletId: null,
      // The person picked the paying wallet in the sheet (contact payments).
      sendingWalletPicked: false,
      // The paying wallet is being connected again from the sheet's "Try again".
      walletReconnecting: false,
      pendingPayment: null,
      merchantCountdown: 0,
      merchantCountdownTimer: null,
      // The refund address row (utils/refundAddress.js), for the payment on
      // screen only: the person's pick ({ address } or { declined: true }),
      // an address they typed, what the service said about the last one,
      // whether it insisted on one after the sheet opened, and whether the
      // person has to choose one before the slide works again.
      refundPick: null,
      refundEntered: null,
      refundProblem: null,
      refundRefusedAddress: null,
      refundRequiredByService: false,
      refundAwaitingPick: false,
      paymentAmount: '',
      paymentComment: '',
      // Currency mode for the user-entered amount when bridging into
      // confirmPayment / executeWithdraw. PaymentConfirmSheet always
      // emits in sats and the bridge handlers leave this at 'sats',
      // but the field stays so the legacy validation paths
      // (validatePaymentAmount, sendAmountSats) keep their fiat branch
      // available in case future callers feed in fiat values directly.
      sendDenomination: 'sats',
      // LUD-21 currency extension: when the sender denominated in the
      // recipient's local currency, the { code, amount } to request via Option A
      // (recipient gets the exact local amount). null for ordinary sats sends.
      sendPayout: null,
      refreshInterval: null,
      showLoadingScreen: true,
      // This home screen carries the session's launch (LaunchMark.vue).
      launching: false,
      currentDisplayMode: null, // set from store in created()
      isSwitchingCurrency: false,
      isSendingPayment: false,
      // An NWC payment still waiting after a few seconds: the wallet may be
      // an app on another phone that wakes by push. Said, not left to a spinner.
      nwcSendWaiting: false,
      // True for the brief completion beat after a send succeeds — drives the
      // CTA's fill-to-100% + checkmark before the success screen appears.
      sendDidSucceed: false,
      fiatRatesLoaded: false,
      secondaryValue: '',
      showWalletSwitcher: false,
      // Fee estimation for Spark Lightning payments
      estimatedFee: null,
      // The estimate is the provider's guess, not a route quote.
      estimatedFeeIsGuess: false,
      // The most the paying wallet's server lets the invoice on the sheet
      // cost (updateServerFeeLimit); null while it has stated none.
      serverFeeLimitSats: null,
      // Why the fee check reached no server, said before the slide.
      connectionNotice: '',
      isEstimatingFee: false,
      arkadeFeeQuote: null,
      // Save-to-contacts after payment
      showSaveContactDialog: false,
      // amountSats lets the post-save handler link the freshly created
      // contact to the outgoing transaction on the next list refresh.
      saveContactData: emptySaveContactData(),
      // L1 Bitcoin pending deposits
      pendingBitcoinDeposits: [],
      bitcoinDepositRead: 0,
      bitcoinDepositPollingInterval: null,
      // Internal transfer modal
      showTransferModal: false,
      // Address Book Quick Modal
      showMenu: false,
      showShareApp: false,
      // Batch Send Modal
      showBatchSend: false,
      // Contact Payment Modal
      // LNURL-Withdraw state
      lnurlWithdrawStatus: 'idle',
      lnurlWithdrawError: null,
      lnurlWithdrawInvoice: null,
      withdrawPaymentMonitor: null,
      withdrawSparkUnsubscribe: null,
      showWithdrawSuccess: false,
      withdrawConfirmedAmount: 0,
      withdrawConfirmedFiat: '',
      // Send-success state. Mirrors the withdraw-success shape so the
      // two surfaces feel like the same pattern. `showSaveContact` is
      // computed once at send time (savable address && not already a
      // contact); flipping it later would be a UX gotcha, so we lock
      // it before opening the modal.
      showSendSuccess: false,
      sendSuccessAmount: 0,
      // The fee the paying wallet reported for the payment on the paid screen, or null.
      sendSuccessFeeSats: null,
      sendSuccessFiat: '',
      sendSuccessRecipient: '',
      sendSuccessWallet: '',
      sendFollowup: null,
      // A Branta-verified business, named on the paid screen with its seal.
      sendSuccessVerified: null,
      sendSuccessLabel: '',
      // The payment is still on its way: the screen shows no success mark.
      sendSuccessPending: false,
      sendSuccessShowSaveContact: false,
      // LUD-09 message from the recipient, shown on the send-success screen.
      sendSuccessAction: null,
      // LUD-21 delivery/verify status shown on the send-success screen — the
      // live result of polling the provider's verify URL (e.g. M-Pesa delivery).
      sendDeliveryStatus: null,
      // LUD-04 (LNURL-auth) — the dialog re-renders the same parsed
      // challenge across steps, so we hold it here rather than passing
      // through emit chains.
      showIdentityAuthDialog: false,
      identityAuthChallenge: null,
      // "Use all" on the send sheet is asking the wallet.
      useAllBusy: false,
    };
  },
  computed: {
    /**
     * How "Use all" finds its amount for the payment on the sheet
     * (utils/useAll), or null where the sheet has none of its own: the
     * request sets the amount, the Bitcoin-address panel brings one, and the
     * till keeps its "Max after fees".
     */
    useAllPlanNow() {
      const amount = this.paymentSheetProps?.amount;
      if (!this.pendingPayment || !amount || this.paymentIntent?.context === 'kiosk-withdraw') return null;
      const how = useAllPlan({
        walletType: this.getSendingWalletType(),
        destinationType: this.pendingDestinationType,
        amountMode: amount.mode,
        balanceSats: this.sendingWalletBalance,
      });
      return how === USE_ALL.NONE ? null : how;
    },

    /** "Use all" as the sheet shows it: the balance, and ready, at work or greyed out. */
    sendUseAll() {
      const how = this.useAllPlanNow;
      if (!how) return null;
      const balance = this.sendingWalletBalance;
      return {
        balanceText: Number.isSafeInteger(balance) ? formatAmount(balance, this.walletStore.useBip177Format) : '',
        ready: how !== USE_ALL.OFF,
        busy: this.useAllBusy,
      };
    },

    kioskWithdrawalMax() {
      if (this.paymentIntent?.context !== 'kiosk-withdraw' || this.paymentSheetProps?.payoutCurrency) return null;
      return boundedPaymentMax(this.sendingWalletBalance, {
        walletType: this.getSendingWalletType(),
        destinationType: this.pendingDestinationType,
        recipientMax: this.paymentSheetProps?.amount?.maxSats,
      });
    },
    contextualPaymentSheet() {
      if (!this.paymentOnly || this.preparationState === 'ready') return this.paymentSheetProps;
      const intent = this.paymentIntent || {};
      const contact = this.addressBookStore.getEntryById(intent.contactId) || intent.contact;
      return {
        recipient: this.recipientFromContact(contact, {
          fallbackName: intent.name || this.$t('Bitcoin payment'),
          fallbackColor: '#F59E0B', addressType: intent.addressType || 'lightning', address: intent.address || '',
        }),
        amount: intent.fixedAmount && intent.amountSats
          ? { mode: 'fixed', fixedSats: intent.amountSats }
          : { mode: 'free', defaultAmount: intent.amountSats || undefined },
        description: intent.note || '',
      };
    },
    /**
     * A tile or shortcut must not cut into these (runOpenAction): a payment
     * on its way or its outcome, a destination still being looked up (its
     * confirm sheet opens when it lands), a confirm sheet holding a resolved
     * payment, and the flows that end in a decision (a request, batch,
     * transfer, PIN migration, identity approval, saving a contact).
     */
    openActionWouldInterrupt() {
      return this.paymentFlow?.active || this.isSendingPayment
        // The sheets own their drafts. Hiding Send resets its text, and
        // reopening Receive resets the amount, note and generated invoice.
        || this.showSendModal || this.showReceiveModal
        || this.sendResolving || this.clipboardResolving
        || this.showSendSheet || this.showWithdrawSheet
        || this.showRequestMoney
        || this.showSendSuccess || this.showWithdrawSuccess
        || this.showBatchSend || this.showTransferModal
        || this.showMigrationDialog || this.showIdentityAuthDialog
        || this.showSaveContactDialog;
    },
    menuButtonLabel() {
      if (!this.socialBucketStore.hasUnseenPayments) return this.$t('Menu');
      const count = this.socialBucketStore.paymentCount;
      return `${this.$t('Menu')}, ${this.$t('{n} payments waiting', { n: count })}`;
    },

    bucketPaymentBadge() {
      const count = this.socialBucketStore.paymentCount;
      return count > 99 ? '99+' : `+${count}`;
    },

    activeWallet() {
      const wallet = this.walletStore.activeWallet;
      return wallet ? { ...wallet, nwcString: wallet.nwcUrl } : null;
    },

    /**
     * Inline gradient for the small Profile avatar in the header. Derived
     * from the identity fingerprint so the icon visually matches the big
     * avatar on the Profile page itself — same identity, same colour.
     * Before bootstrap, the helper returns a tasteful default so the
     * button never renders flat or empty.
     */
    profileAvatarStyle() {
      const { from, to } = identityFingerprintToGradient(
        this.identityStore?.fingerprint,
      );
      return { background: `linear-gradient(135deg, ${from} 0%, ${to} 100%)` };
    },

    /**
     * Funds the active wallet holds but cannot spend right now: boarding
     * deposits still confirming, plus change that landed below the dust
     * threshold and needs a recovery pass before it is spendable again.
     * Zero for every backend that reports no such split.
     */
    unspendableSats() {
      const details = this.walletStore.balanceDetails?.[this.activeWallet?.id];
      if (!details) return 0;
      return Math.max(0, Number(details.pending || 0) + Number(details.recoverable || 0));
    },

    unspendableLabel() {
      const amount = formatAmount(this.unspendableSats, this.walletStore.useBip177Format);
      return `${amount} ${this.$t('becoming available')}`;
    },

    /** The canonical wallet and connection that own every preview read. */
    lastPreviewContext() {
      // activeWallet is a presentation copy (it adds nwcString). Ownership
      // must use the canonical store object, as the balance/lifetime guards do.
      const wallet = this.walletStore.wallets.find(w => w.id === this.walletStore.activeWalletId);
      const walletId = wallet?.id || null;
      const owner = walletId ? this.walletStore.getProvider(walletId) : null;
      const epoch = walletId ? this.walletStore.walletEpoch(walletId) : 0;
      return {
        walletId, wallet, walletType: wallet?.type || 'nwc', owner,
        epoch,
        isCurrent: () => this.walletStore.activeWalletId === walletId
          && this.walletStore.wallets.includes(wallet)
          && this.walletStore.getProvider(walletId) === owner
          && this.walletStore.walletEpoch(walletId) === epoch,
      };
    },

    lastPreviewAmount() {
      if (['receipt', 'unavailable'].includes(this.latestTransactionState.phase)) {
        const sats = this.latestTransactionState.receipt?.amountSats;
        return Number.isSafeInteger(sats) && sats > 0
          ? `+${formatAmount(sats, this.walletStore.useBip177Format)}` : '';
      }
      return this.lastTxAmountDisplay;
    },

    lastPreviewFiat() {
      if (!['receipt', 'unavailable'].includes(this.latestTransactionState.phase)) return this.lastTxFiatDisplay;
      const sats = this.latestTransactionState.receipt?.amountSats;
      if (!Number.isSafeInteger(sats) || sats <= 0) return '';
      const currency = this.walletStore.preferredFiatCurrency || 'USD';
      const fiat = fiatRatesService.convertSatsToFiatSync(sats, currency);
      return fiat == null ? '' : approximately(formatFiatAmount(fiat, currency), this.$t('about'));
    },

    /** Direction vocabulary is shared with the transaction list. */
    lastTxIsIncoming() {
      const tx = this.lastTransaction;
      if (!tx) return false;
      const t = (tx.type || '').toLowerCase();
      if (t === 'receive' || t === 'received' || t === 'incoming') return true;
      if (t === 'send' || t === 'sent' || t === 'outgoing') return false;
      // Last-resort fallback — some providers encode direction in the sign.
      return Number(tx.amount) > 0;
    },

    lastTxIcon() {
      return this.lastTxIsIncoming ? 'tabler:arrow-down-left' : 'tabler:arrow-up-right';
    },

    /**
     * NIP-57 zap info for the previewed transaction. The home preview
     * keeps the provider's raw direction vocabulary ('receive' /
     * 'incoming' / sign-of-amount), so normalize just the type before
     * asking the shared recognizer.
     */
    lastTxZap() {
      const tx = this.lastTransaction;
      if (!tx || !this.lastTxIsIncoming) return null;
      return zapInfoFromTx({
        type: 'incoming',
        description: tx.description || tx.memo || '',
      });
    },

    /**
     * Movement-type badge for the preview — the same vocabulary as the
     * transaction list (received / sent / POS / batch / transfer / zap),
     * so the home row and the history read identically.
     */
    lastTxBadge() {
      const tx = this.lastTransaction;
      if (!tx) return null;
      if (tx.status === 'pending') return { icon: 'tabler:clock', cls: 'tx-badge-aux' };
      if ((tx.status ?? 'completed') !== 'completed') return null;
      if (this.lastTxZap) return { icon: NOSTRICH_HEAD_ICON, cls: 'tx-badge-zap' };
      try {
        const source = this.transactionMetadataStore?.getSourceForTransaction(tx.id, this.activeWallet?.id);
        if (source === 'kiosk') return { icon: 'tabler:building-store', cls: 'tx-badge-pos' };
        if (source === 'batch') return { icon: 'tabler:stack-2', cls: 'tx-badge-aux' };
        if (source === 'internal-transfer') return { icon: 'tabler:arrows-exchange', cls: 'tx-badge-aux' };
        if (source === 'social-bucket') return { icon: 'tabler:user-dollar', cls: 'tx-badge-aux' };
      } catch { /* metadata store not ready — direction still applies */ }
      return this.lastTxIsIncoming
        ? { icon: 'tabler:arrow-down-left', cls: 'tx-badge-in' }
        : { icon: 'tabler:arrow-up-right', cls: 'tx-badge-out' };
    },

    /**
     * Address-book contact linked to the most recent transaction, if
     * any. Drives the preview widget's avatar + title so the user
     * sees "DrShift  ←  picture" instead of the generic
     * "Payment Sent ← up-arrow" once a contact is associated. The
     * association is written at send time by confirmPayment.
     */
    lastTxContact() {
      const tx = this.lastTransaction;
      if (!tx || !tx.id || !this.transactionMetadataStore) {
        return null;
      }
      try {
        // Same live resolution as the history list: explicit contactId,
        // then manual removal, then the durable recipient address. This
        // is why the home-screen preview now matches the list instead of
        // only reacting to an explicit contactId.
        return this.transactionMetadataStore.getContactForTransaction(tx.id, this.activeWallet?.id) || null;
      } catch {
        return null;
      }
    },

    /**
     * Picture URL for the last-tx preview when there's no linked contact
     * but we still know who this was: a resolved Nostr counterparty's
     * profile picture (stamped at send time), or, for the phone-number
     * payout rail, the provider's bundled logo. null when neither applies
     * — the preview then falls back to the plain direction icon.
     */
    lastTxAvatarPicture() {
      const tx = this.lastTransaction;
      if (!tx || !tx.id || !this.transactionMetadataStore) return null;
      try {
        const avatar = this.transactionMetadataStore.getCounterpartyAvatarForTransaction(tx.id, this.activeWallet?.id);
        if (avatar?.picture) return avatar.picture;
        // Zap: the zapper's relay profile picture, reactive through the
        // shared cache — the preview upgrades in place when it lands.
        if (this.lastTxZap) {
          const picture = zapperPicture(this.lastTxZap);
          if (picture) return picture;
        }
        if (this.transactionMetadataStore.getSourceForTransaction(tx.id, this.activeWallet?.id) === 'phone') {
          const meta = this.transactionMetadataStore.getMetadataForTransaction(tx.id, this.activeWallet?.id);
          if (meta?.recipientAddress) {
            const svc = matchLnAddressService(meta.recipientAddress);
            return svc?.logo || svc?.flag || null;
          }
        }
        return null;
      } catch {
        return null;
      }
    },

    /**
     * The stamped recipient address backing lastTxAvatarPicture, carried
     * alongside it as ContactAvatar's `entry.address` — its own bundled
     * provider-logo lookup, not the explicit `picture` URL gate (which
     * only accepts https/data URLs and would reject a bundled asset path).
     */
    lastTxAvatarAddress() {
      const tx = this.lastTransaction;
      if (!tx || !tx.id || !this.transactionMetadataStore) return '';
      try {
        const meta = this.transactionMetadataStore.getMetadataForTransaction(tx.id, this.activeWallet?.id);
        return meta?.recipientAddress || '';
      } catch {
        return '';
      }
    },

    /**
     * Keep the same identity and quoted-message hierarchy as History.
     * The destination remains available for lookup even when it isn't a title.
     */
    lastTxHeading() {
      const tx = this.lastTransaction;
      const walletId = this.activeWallet?.id;
      if (tx?.status === 'pending') {
        return { text: this.$t(this.lastTxIsIncoming ? 'Awaiting payment' : 'Sending…'), kind: 'generic' };
      }
      const store = this.transactionMetadataStore;
      const business = tx?.type === 'outgoing' && tx.id && store?.getMerchantVerificationForTransaction(tx.id, walletId);
      const label = tx?.id && store?.getLabelForTransaction(tx.id, walletId);
      const name = [business?.name, this.lastTxContact?.name, label].find(value => value && !isRawPaymentIdentifier(value));
      if (name) return { text: name, kind: 'name' };
      const source = tx?.id && store?.getSourceForTransaction(tx.id, walletId);
      if (source === 'auto-transfer') return { text: this.$t('Auto-Transfer'), kind: 'name' };
      if (source === 'returned') return { text: this.$t('Back in your balance'), kind: 'name' };
      if (this.lastTxZap) {
        return { text: zapperDisplayName(this.lastTxZap) || this.$t('Zap received'), kind: 'name' };
      }
      const title = activityTitle({
        address: this.lastTxIsIncoming ? '' : this.lastTxAvatarAddress, message: this.lastTxMessage, incoming: this.lastTxIsIncoming,
      }, this.$t.bind(this));
      return { text: title.full, kind: title.kind };
    },

    /**
     * The human message on the previewed transaction: a zap's note, else
     * the payer's comment, else the invoice description, else what the
     * payment link said — never one of the placeholder memos BuhoGO
     * writes on the user's behalf. '' when there is no text at all.
     */
    lastTxMessage() {
      if (this.lastTxZap) return isRawPaymentIdentifier(this.lastTxZap.note) ? '' : this.lastTxZap.note || '';
      const tx = this.lastTransaction;
      return getTxMessage(tx, this.transactionMetadataStore?.getDescriptionForTransaction(tx?.id, this.activeWallet?.id));
    },

    lastTxTimeAgo() {
      if (!this.lastTransaction) return '';
      // Providers variously expose timestamp / settled_at / createdTime
      // depending on the underlying SDK. Try each in order.
      const ts =
        this.lastTransaction.timestamp ??
        this.lastTransaction.settled_at ??
        this.lastTransaction.createdTime ??
        null;
      const time = this.formatRelativeTime(ts);
      if (this.lastTransaction.status === 'pending') return `${this.$t('Pending')} · ${time}`;
      // Same rule as the history list: the message rides here in quotes,
      // unless the top line is already carrying it — the same text must
      // never appear twice in one preview.
      const address = this.lastTxAvatarAddress;
      if (!this.lastTxIsIncoming && this.lastTxHeading.kind === 'generic' && isDirectDestination(address) && address.length > 15) {
        return time + ' · …' + address.slice(-6);
      }
      if (this.lastTxHeading.kind === 'message') return time;
      const message = this.lastTxMessage;
      return message && message !== this.lastTxHeading.text ? `“${message}” · ${time}` : time;
    },

    /**
     * The "user-meaningful" amount in sats for the home-page
     * preview widget. Same derivation as TransactionDetails and
     * TransactionHistory:
     *   - Outgoing with a fee → recipient amount (gross − fee)
     *   - Otherwise → gross
     *
     * Keeps the three surfaces telling the same story so a user who
     * sees "−₿ 5" on the home widget, taps through to the history
     * row showing "−₿ 5", and opens the detail page showing "−₿ 5"
     * never has to reconcile three different headline numbers.
     */
    lastTxDisplayAmountSats() {
      if (!this.lastTransaction) return 0;
      // The normalizer computed the recipient amount with the correct
      // per-provider fee semantics — trust it when present.
      const recipient = Number(this.lastTransaction.recipientSats);
      if (Number.isFinite(recipient)) return Math.abs(recipient);
      const gross = Math.abs(Number(this.lastTransaction.amount) || 0);
      const fee = Number(this.lastTransaction.fee) || 0;
      if (!this.lastTxIsIncoming && fee > 0) {
        return Math.max(0, gross - fee);
      }
      return gross;
    },

    lastTxAmountDisplay() {
      if (!this.lastTransaction) return '';
      const sign = this.lastTxIsIncoming ? '+' : '-';
      // Use the same formatter the rest of the app uses so unit
      // (sats / BTC) and BIP-177 formatting match.
      const formatted = formatAmount(this.lastTxDisplayAmountSats, this.walletStore.useBip177Format);
      return `${sign}${formatted}`;
    },

    lastTxFiatDisplay() {
      if (!this.lastTransaction) return '';
      const sats = this.lastTxDisplayAmountSats;
      if (sats === 0) return '';
      const currency = this.walletStore.preferredFiatCurrency || 'USD';
      const fiat = fiatRatesService.convertSatsToFiatSync(sats, currency);
      if (fiat === null || fiat === undefined) return '';
      // "about $0.02" matches the reference mock's softer tone vs an
      // exact value, which is appropriate for a preview.
      const fiatPart = approximately(formatFiatAmount(fiat, currency), this.$t('about'));
      // Append a compact fee note when there's a fee to surface, so
      // the home widget visibly reconciles "I sent X, the network
      // took Y" without needing a new row. Parens (not a "+"
      // prefix) so the fee can't be misread as positive income on
      // a small surface. Matches TransactionHistory's badge shape
      // for consistency.
      // feeSats is null (not 0) when the provider doesn't report a fee
      // (Arkade) — suppress the note rather than claim a free payment.
      const fee = Number(this.lastTransaction.feeSats ?? this.lastTransaction.fee) || 0;
      if (!this.lastTxIsIncoming && fee > 0) {
        const feeFormatted = formatAmount(fee, this.walletStore.useBip177Format);
        return `${fiatPart} (${feeFormatted} ${this.$t('fee')})`;
      }
      return fiatPart;
    },
    walletDisplayName() {
      if (!this.activeWallet) return '';
      return this.activeWallet.name;
    },
    isSparkWallet() {
      return this.walletStore.isActiveWalletSpark;
    },
    autoWithdrawResult() {
      const awStore = useAutoWithdrawStore()
      return awStore.lastResult
    },
    ratesStale() {
      return fiatRatesService.areRatesStale();
    },
    needsAmountInput() {
      if (!this.pendingPayment) return false;

      // LNURL-withdraw has its own amount handling
      if (this.pendingPayment.type === 'lnurl_withdraw') return false;

      // Spark / Arkade addresses need amount input — except a Spark invoice
      // that carries its own amount, which locks the sheet.
      if (this.pendingPayment.type === 'spark_address' || this.pendingPayment.sparkAddress ||
          this.pendingPayment.type === 'arkade_address' || this.pendingPayment.arkadeAddress) {
        return !(this.pendingPayment.fixedAmountSats > 0);
      }

      // Bitcoin on-chain (Arkade offboard via the send sheet): a bare bc1
      // address carries no amount; a BIP21 one may. Ask unless we already have it.
      if (this.pendingPayment.bitcoinAddress) {
        return !(this.pendingPayment.amount > 0);
      }

      // Lightning Address always needs amount input (no embedded amount in address)
      if (this.pendingPayment.type === 'lightning_address' || this.pendingPayment.lightningAddress) {
        // Use isFixedAmount flag if available (from NWC processing)
        if (this.pendingPayment.isFixedAmount !== undefined) {
          return !this.pendingPayment.isFixedAmount;
        }
        // For Spark wallet (no LNURL info fetched yet), always require amount
        if (!this.pendingPayment.minSendable && !this.pendingPayment.maxSendable) {
          return true;
        }
        // Check if min equals max (fixed amount from LNURL info)
        return this.pendingPayment.minSendable !== this.pendingPayment.maxSendable;
      }

      // Check for LNURL payments
      if (this.pendingPayment.type === 'lnurl' || this.pendingPayment.type === 'lnurl_pay') {
        if (this.pendingPayment.isFixedAmount !== undefined) {
          return !this.pendingPayment.isFixedAmount;
        }
        return this.pendingPayment.minSendable !== this.pendingPayment.maxSendable;
      }

      // Zero-amount invoices need amount input
      return (this.pendingPayment.type === 'lightning_invoice' && this.pendingPayment.amount === 0) ||
             (this.pendingPayment.type === 'invoice' && this.pendingPayment.amount === 0);
    },
    sendAmountSats() {
      if (!this.needsAmountInput) return 0;
      const val = parseFloat(this.paymentAmount);
      if (!val || val <= 0) return 0;
      if (this.sendDenomination === 'fiat') {
        return fiatRatesService.convertFiatToSatsSync(val, this.preferredFiatCurrency) || 0;
      }
      return Math.floor(val);
    },
    canConfirmPayment() {
      if (!this.pendingPayment) return false;
      if (this.brantaConfirming || this.pendingPayment.brantaMismatch || this.pendingPayment.branta?.status === BRANTA_STATUS.TAMPERED) return false;
      if (this.isEstimatingFee) return false;
      // The sheet disables the slide for a wallet that cannot pay; the
      // pipeline refuses it too, so no stray event can send from one.
      if (this.sendingWalletBlock) return false;
      // The same for the refund row: details BuhoGO cannot share, a needed
      // address missing, or the one the service just refused.
      if (this.payerRule.blocked) return false;
      if (this.payerRule.show && this.payerRule.required && !this.refundAddress) return false;
      if (sameRefundAddress(this.refundAddress, this.refundRefusedAddress)) return false;
      if (this.needsAmountInput) {
        const sats = this.sendAmountSats;
        if (sats <= 0) return false;
        // Local-currency (LUD-21 #207) send: the sheet already validated the
        // amount against the provider's own local min/max. `sats` here is a
        // fee-less estimate, so re-checking it against the sat bounds would
        // wrongly reject valid amounts (e.g. the provider's advertised minimum,
        // whose estimate can floor just below minSats). Trust the sheet.
        if (this.sendPayout) return true;
        return this.validatePaymentAmount(this.paymentAmount) === true;
      }
      return true;
    },

    /**
     * Adapter from the legacy `pendingPayment` shape to the
     * PaymentConfirmSheet `payment` prop shape. Centralizing the mapping
     * here keeps Wallet.vue's send-pipeline state untouched while the
     * sheet stays decoupled from any wallet/legacy specifics.
     */
    paymentSheetProps() {
      const p = this.pendingPayment;
      if (!p) return null;

      // Consumer-wallet identity (Wallet of Satoshi, Phoenix, Blink, …),
      // recognized locally by the address domain. Applied as a backfall below.
      const walletBrand = this.resolveWalletBrand(p);

      // Nostr-native address (npub.cash & co.): the address local part is an
      // npub, i.e. a real person. Decoded here so the recipient can become
      // their name + avatar instead of a 63-char key. null for every normal
      // address. Works off the resolved address for both entry shapes.
      const npubIds = npubFromLightningAddress(p.lightningAddress || walletBrand?.address);

      // The Nostr person to show, from EITHER the npub-handle above OR a bare
      // npub/nprofile/NIP-05 we resolved at send time (pubkey + profile carried
      // on the payment). Either way the recipient becomes the real person.
      const nostrPubkey = npubIds?.pubkey || p.nostrPubkey || null;
      const nostrNpub = npubIds?.npub || p.nostrNpub || null;

      // ── Recipient ─────────────────────────────────────────────
      // A till payment gets the store as hero: its logo, or the storefront
      // mark when there is none (or it fails to load). Otherwise we use
      // the address itself as the display name:
      // for Lightning addresses that already reads cleanly ("alice@…"),
      // and for Spark/invoice we surface a generic "Lightning Invoice"
      // label so the user knows what they're paying.
      let recipient;
      if (p.merchant) {
        recipient = {
          name: p.merchant.displayName,
          logoUrl: p.merchant.logo,
          service: true,
          color: '#3B82F6',
          addressType: 'lightning',
          address: ''
        };
      } else if (p.lightningAddress) {
        // If the destination matches a saved contact, surface their
        // local name + color (and Nostr avatar when present) instead
        // of the raw address. Works for every entry path — picker,
        // typed address, or pasted link — because the lookup is on
        // the resolved address, not on how it arrived.
        const contact = this.addressBookStore.findContactByAddress(p.lightningAddress);
        recipient = this.recipientFromContact(contact, {
          fallbackName: p.contactName || this.$t('Bitcoin payment'),
          fallbackColor: '#F59E0B',
          addressType: 'lightning',
          address: p.lightningAddress,
        });

        // Fiat-payout services (Tando, Bitzed, …): recognized locally by
        // the address domain and branded by destination country, not by
        // provider. Synchronous, no network lookup. A saved contact always
        // wins, mirroring the Branta guard below.
        const lnService = matchLnAddressService(p.lightningAddress);
        if (lnService && !recipient.matchedContact) {
          // Prefer the partner logo (Tando / Bitzed / ChapSmart) over the plain
          // country flag; fall back to the flag if a provider has no logo.
          recipient.logoUrl = lnService.logo || lnService.flag;
          // Show the number in readable international form (+260 777 491 011)
          // rather than the raw handle (0777491011 / 260777491011).
          recipient.name = formatPhoneHandle(lnService.code, lnService.handle);
          recipient.lnService = {
            hint: this.$t(lnService.hint),
          };
        }

        // Identity backfall — a saved contact or a payout service (both above)
        // always wins. A resolved Nostr person beats plain wallet branding.
        if (!recipient.matchedContact && !recipient.lnService) {
          if (nostrPubkey) {
            // Nostr person — npub.cash address, or a bare npub/NIP-05 we resolved.
            recipient = this.buildNostrPersonRecipient(
              p, nostrPubkey, nostrNpub, p.lightningAddress, walletBrand ? walletBrand.brand : null
            );
          } else if (walletBrand) {
            // Consumer-wallet branding: the hosting wallet's logo + username
            // read far friendlier than a raw address.
            recipient.logoUrl = walletBrand.brand.logo;
            recipient.logoContain = walletBrand.brand.logoContain === true;
            recipient.logoInset = walletBrand.brand.logoInset || '';
            recipient.logoBg = walletBrand.brand.logoBg || '';
            recipient.name = walletBrand.handle || walletBrand.brand.name;
            recipient.walletBrand = walletBrand.brand.name;
          }
        }
      } else if (p.sparkAddress) {
        const contact = this.addressBookStore.findContactByAddress(p.sparkAddress);
        recipient = this.recipientFromContact(contact, {
          // Payment-language unification: an anonymous destination is just
          // "Bitcoin payment" with the ₿ identity — the rail never leaks.
          // The full string stays one tap away under "Show details".
          fallbackName: this.$t('Bitcoin payment'),
          fallbackColor: '#F7931A',
          fallbackInitial: '₿',
          addressType: 'spark',
          address: p.sparkAddress,
        });
      } else if (p.arkadeAddress) {
        const contact = this.addressBookStore.findContactByAddress(p.arkadeAddress);
        recipient = this.recipientFromContact(contact, {
          fallbackName: this.$t('Bitcoin payment'),
          fallbackColor: '#F7931A',
          fallbackInitial: '₿',
          addressType: 'arkade',
          address: p.arkadeAddress,
        });
      } else if (p.bitcoinAddress) {
        const contact = this.addressBookStore.findContactByAddress(p.bitcoinAddress);
        recipient = this.recipientFromContact(contact, {
          // Contact-pay and deep-link entries carry the name even when the
          // address isn't in the local book — show it over the generic label.
          fallbackName: p.contactName || this.$t('Bitcoin payment'),
          fallbackColor: '#F7931A',
          fallbackInitial: p.contactName ? undefined : '₿',
          addressType: onchainAddressType(p.bitcoinAddress),
          address: p.bitcoinAddress,
        });
      } else if (p.type === 'lnurl' || p.type === 'lnurl_pay') {
        const address = p.lnurl || (typeof p.data === 'string' ? p.data : '');
        const contact = this.addressBookStore.findContactByAddress(address);
        if (contact) {
          recipient = this.recipientFromContact(contact, {
            fallbackName: lnurlDomain(address),
            fallbackColor: '#F7931A',
            addressType: 'lnurl',
            address,
          });
        } else if (nostrPubkey) {
          // Nostr person reached via a raw LNURL (npub.cash, or a resolved
          // bare npub whose profile carried a lud06 LNURL). Reveal the npub /
          // address rather than the opaque bech32.
          recipient = this.buildNostrPersonRecipient(
            p, nostrPubkey, nostrNpub,
            walletBrand?.address || nostrNpub || (typeof p.data === 'string' ? p.data : ''),
            walletBrand ? walletBrand.brand : null
          );
        } else if (walletBrand) {
          recipient = {
            name: walletBrand.handle || walletBrand.brand.name,
            color: '#3B82F6',
            addressType: 'lightning',
            logoUrl: walletBrand.brand.logo,
            logoContain: walletBrand.brand.logoContain === true,
            logoInset: walletBrand.brand.logoInset || '',
            logoBg: walletBrand.brand.logoBg || '',
            walletBrand: walletBrand.brand.name,
            address: walletBrand.address || (typeof p.data === 'string' ? p.data : '')
          };
        } else {
          recipient = {
            name: serviceTitle(p.serviceMeta, lnurlDomain(address)) || this.$t('Bitcoin payment'),
            color: '#F7931A',
            service: true,
            addressType: 'lnurl',
            address,
            addressLabel: lnurlDomain(address),
          };
        }
      } else {
        // BOLT11 invoice or unknown — the unified "Bitcoin payment"
        // identity with the ₿ mark, never a stray letter. The memo (when
        // the invoice carries one) shows exactly once, in the payment-
        // indicator row below the hero; the raw BOLT11 stays one tap away.
        // A request paid from the chat names who it is for: the contact (or
        // the name the chat knows), since the invoice itself names nobody.
        const contact = p.paymentContactId ? this.addressBookStore.getEntryById(p.paymentContactId) : null;
        recipient = this.recipientFromContact(contact, {
          fallbackName: p.contactName || this.$t('Bitcoin payment'),
          fallbackColor: '#F7931A',
          fallbackInitial: p.contactName ? undefined : '₿',
          addressType: 'invoice',
          // The raw destination for invoices is the BOLT11 itself, surfaced
          // (folded) under the payment indicator for manual verification.
          address: p.invoice || p.data || ''
        });
      }

      if (p.contactName && !recipient.matchedContact && !p.merchant) recipient.name = p.contactName;
      if (isRawPaymentIdentifier(recipient.name)) recipient.name = this.$t('Bitcoin payment');

      // ── Branta merchant verification (brantaReview) ──
      // While the check runs, the row holds its place. A verified business
      // becomes the recipient, a saved contact's name included: the
      // verified identity is what is being paid. Its logo is fitted whole
      // on the avatar plate. Curated retail merchants keep their own.
      if (p.branta?.status === BRANTA_STATUS.CHECKING) recipient.checking = true;
      const bv = brantaVerificationOf(p);
      if (bv && !p.merchant) {
        if (bv.name) recipient.name = bv.name;
        const avatar = brantaAvatar(bv);
        if (avatar) {
          recipient.logoUrl = avatar.url;
          recipient.logoBg = avatar.background;
          recipient.logoContain = true;
          recipient.logoInset = '';
        }
        // Keep the complete checked snapshot for current proof details:
        // artwork, historical check time, environment and exact destination.
        recipient.verification = { ...bv };
      }

      // ── Amount mode ───────────────────────────────────────────
      // Source of truth precedence:
      //   1. Invoice with baked amount → fixed
      //   2. LNURL/Lightning Address with min===max (or isFixedAmount) → fixed
      //   3. LNURL/Lightning Address with bounded min/max → range
      //   4. Anything else (Spark, zero-amount invoice) → free
      let amount;
      if (p.amount > 0 && !p.lightningAddress && !this.needsAmountInput) {
        amount = { mode: 'fixed', fixedSats: p.amount };
      } else if (p.fixedAmountSats) {
        amount = { mode: 'fixed', fixedSats: p.fixedAmountSats };
      } else if (p.isFixedAmount && p.minSendable) {
        amount = { mode: 'fixed', fixedSats: Math.floor(p.minSendable / 1000) };
      } else if (p.minSendable && p.maxSendable && p.minSendable !== p.maxSendable) {
        amount = {
          mode: 'range',
          minSats: Math.ceil(p.minSendable / 1000),
          maxSats: Math.floor(p.maxSendable / 1000)
        };
        // A payment made for a request arrives with its amount (the sender
        // still confirms it); outside the range it would only mislead.
        const wanted = p.prefill?.amountSats;
        if (wanted >= amount.minSats && wanted <= amount.maxSats) amount.defaultAmount = wanted;
      } else {
        // No maximum from the recipient: the app's own applies
        // (validatePaymentAmount), and the sheet says it like a recipient's.
        // A Bitcoin address paid from a Spark wallet is not held to it
        // (executeSparkL1Withdrawal).
        amount = {
          mode: 'free',
          ...(this.isSparkL1Payment ? {} : { maxSats: APP_MAX_PAYMENT_SATS }),
          // The least a Bitcoin address can be sent: named before the first
          // digit, like a recipient's own minimum (utils/bitcoinDust).
          ...(p.bitcoinAddress ? { minSats: bitcoinDustLimit(this.l1DestinationAddress || p.bitcoinAddress) } : {}),
        };
        if (p.prefill?.amountSats > 0) amount.defaultAmount = p.prefill.amountSats;
      }

      // ── Payout currency (LUD-21 currency extension #207) ──────
      // When the provider advertises a local payout currency, hand it to the
      // sheet so the sender can denominate in the recipient's currency (TZS/
      // KES/ZMW). `multiplier` is millisats per 1 unit — the sheet derives the
      // sat estimate from it, so we need no external rate for TZS.
      // Offered only for a wallet that sends such an amount as it is typed:
      // an NWC wallet pays the estimate in Bitcoin, so the recipient would
      // not get the amount in their currency the sheet showed.
      let payoutCurrency = null;
      const cur = p.currency;
      if (cur && cur.code && Number(cur.multiplier) > 0 && sendsPayoutAmount(this.getSendingWalletType())) {
        payoutCurrency = {
          code: cur.code,
          symbol: cur.symbol || cur.code,
          decimals: Number.isInteger(cur.decimals) ? cur.decimals : 0,
          minSendable: Number(cur.minSendable) || 0,
          maxSendable: Number(cur.maxSendable) || 0,
          multiplier: Number(cur.multiplier)
        };
      }
      // Pay again: the amount the recipient was sent in their own currency,
      // while they still offer it and the paying wallet sends it as such
      // (an NWC wallet pays the sat estimate only).
      const lastPayout = p.prefill?.payout;
      if (payoutCurrency && amount.mode !== 'fixed' && sendsPayoutAmount(this.getSendingWalletType()) && lastPayout?.code === payoutCurrency.code) {
        const local = Number(lastPayout.amount.toFixed(payoutCurrency.decimals));
        const { minSendable: min, maxSendable: max } = payoutCurrency;
        if ((!min || local >= min) && (!max || local <= max)) amount.defaultPayout = local;
      }

      // What the payment costs, said before it is confirmed:
      //   - a number is the provider's quote for the prepared payment;
      //   - "Up to" is a limit the payment is then held to (a Spark wallet
      //     paying an address or a payment link, whose invoice exists only
      //     after the confirm, or an invoice it could not quote:
      //     sendSparkPayment / payLightningAddress), or one the wallet's own
      //     server holds the invoice to and stated for it (LNbits:
      //     updateServerFeeLimit);
      //   - "Free" is said only from a quote of zero (a Spark transfer the
      //     SDK prepared). A transfer between Arkade addresses has no quote
      //     and nothing the app can hold it to, so no fee claim is made;
      //   - only where the wallet can say nothing beforehand does the sheet
      //     say that the fee is calculated when sending.
      // A fee guess is never shown as a number.
      let feeEstimate = null;
      const payerType = this.getSendingWalletType();
      const hasQuotedFee = !this.estimatedFeeIsGuess && Number.isFinite(this.estimatedFee) && this.estimatedFee >= 0;
      const canQuote = (payerType === 'spark' && !p.bitcoinAddress)
        || (payerType === 'arkade' && !!p.bitcoinAddress);
      // "Up to" is said only of a wallet something holds to that limit.
      const appHeld = feeLimitHolder(payerType) === FEE_LIMIT_HOLDER.APP;
      const serverHeld = feeLimitHolder(payerType) === FEE_LIMIT_HOLDER.SERVER && !!p.invoice;
      if ((canQuote || serverHeld) && this.isEstimatingFee) {
        feeEstimate = { sats: null, isEstimating: true };
      } else if (serverHeld && Number.isSafeInteger(this.serverFeeLimitSats)) {
        // A limit of nothing is a payment that cannot cost anything.
        // The server's figure covers its own service fee too, where it charges one.
        feeEstimate = { sats: this.serverFeeLimitSats, isEstimating: false, isLimit: this.serverFeeLimitSats > 0, coversServiceFee: true };
      } else if (canQuote && hasQuotedFee) {
        feeEstimate = {
          sats: this.estimatedFee, isEstimating: false,
          ...(payerType === 'spark' && p.sparkAddress && this.estimatedFee === 0
            ? { label: this.$t('Free · instant') } : {}),
        };
      } else if (appHeld && p.invoice) {
        // No quote for this invoice (the wallet could only guess): the
        // limit the send is then held to (sparkInvoiceFeeTerms).
        const { limitSats } = this.sparkInvoiceFeeTerms(this.payingAmountSats);
        if (limitSats > 0) feeEstimate = { sats: limitSats, isEstimating: false, isLimit: true };
      } else if (appHeld && (p.lightningAddress || p.lnurl) && p.type !== 'lnurl_withdraw') {
        const limit = unquotedFeeLimitSats(this.payingAmountSats);
        // An amount typed in the recipient's currency is only an estimate in
        // Bitcoin: the service adds its own fee to the invoice, and the
        // invoice is refused above payoutCeilingSats. The most that can be
        // charged on top of the estimate is that allowance plus the limit.
        if (limit > 0) {
          feeEstimate = {
            sats: limit, isEstimating: false, isLimit: true,
            payoutSats: payoutCeilingSats(this.payingAmountSats) - this.payingAmountSats + limit,
          };
        }
      }
      const feeNotice = this.payingAmountSats > 0 && !feeEstimate && !p.bitcoinAddress
        ? this.$t('Fee calculated when sending.') : '';

      return {
        recipient,
        amount,
        details: this.paymentDetailsFor(p, recipient),
        feeNotice,
        // On-chain sends always take the deliberate slide gesture — every
        // L1 transaction is irreversible, regardless of amount. So does a
        // payment made again: its amount was filled in, not typed.
        forceSlide: !!p.bitcoinAddress || !!p.repeat,
        // Description precedence is deliberate: the invoice / LNURL memo
        // (what the user is actually paying for) wins; Branta's
        // platform-level description is only a fallback when no memo exists.
        // The verified identity (name + logo + badge) is surfaced above.
        // For a recognized consumer wallet (or a resolved Nostr person) the
        // "memo" is just boilerplate metadata ("Pay to Wallet of Satoshi user:
        // …"), already conveyed by the logo + name + brand hint, so we drop it
        // rather than repeat it.
        description: (walletBrand || nostrPubkey || p.description === recipient.name) ? '' : (p.description || p.defaultDescription || (bv && bv.description)
          // A chat request's note: what the payment is for (an LNURL invoice carries no memo).
          || (recipient.addressType === 'invoice' ? p.prefill?.note : '') || ''),
        commentAllowed: !!p.commentAllowed,
        commentMaxLength: p.commentAllowed || 100,
        ...(p.prefill?.note ? { defaultComment: p.prefill.note } : {}),
        // Merchant-driven extras — countdown, ZAR fallback, stale rates.
        // The sheet hides each of these when the corresponding field is
        // absent, so we can wire them unconditionally here.
        countdown: this.merchantCountdown > 0
          ? { seconds: this.merchantCountdown, urgentBelow: 20 }
          : null,
        zarAmount: p.zarAmount || null,
        ratesStale: !!(p.merchant && this.ratesStale),
        connectionNotice: this.connectionNotice,
        reviewNotice: this.reviewNotice,
        feeEstimate,
        payoutCurrency,
        refund: this.refundSheet,
        // LUD-18: the service requires details BuhoGO never shares.
        payerBlocked: this.payerRule.blocked
      };
    },

    // ───── Refunds to (LUD-18) ─────

    /** How the sheet handles what the service asks about the payer. */
    payerRule() {
      const p = this.pendingPayment;
      const isPayRequest = !!p && p.type !== 'lnurl_withdraw' && !!(p.lightningAddress || p.lnurl);
      const rule = payerAddressRule(isPayRequest ? p.payerData : null, { tillPayment: this.isTillPayment(p) });
      // The service turned it down without an address after the sheet
      // opened: from here on it is needed, whatever it said at first.
      if (isPayRequest && this.refundRequiredByService && !rule.blocked) {
        return {
          ...rule,
          show: true,
          required: true,
          canDecline: false,
          purpose: rule.purpose || (this.isTillPayment(p) ? PAYER_ADDRESS_PURPOSE.REFUND : PAYER_ADDRESS_PURPOSE.IDENTIFY),
        };
      }
      return rule;
    },

    /** The profile's payment address, once the active identity's profile is read. */
    profilePaymentAddress() {
      const profile = this.profileStore;
      if (!profile?.hydrated || profile.hydratedProfileKey !== profile._profileStorageKey?.()) return null;
      return payerIdentifier(profile.lud16);
    },

    /**
     * The identity's Social Bucket address, the refund row's last resort.
     * Offered only for an identity whose key is on this phone: the bucket is
     * emptied by signing with that key, which a signer app cannot do here,
     * and a refund must land where this phone can collect it.
     */
    socialBucketAddress() {
      const identity = this.identityStore;
      if (!identity?.bootstrapped || identity.identityCapabilities?.rawKey !== true) return null;
      return payerIdentifier(npubCashAddress(identity.nostrNpub));
    },

    /** The addresses the row offers, for the wallet that pays. */
    refundOptions() {
      if (!this.payerRule.show) return [];
      return refundAddressOptions({
        wallets: this.walletStore.wallets,
        payerWalletId: this.payerWalletId,
        addressOf: (wallet) => this.walletStore.lightningAddressOf(wallet),
        profileAddress: this.profilePaymentAddress,
        // Only a refund falls back to the bucket. A service that merely
        // wants to know who paid never gets the public code unasked.
        bucketAddress: this.payerRule.purpose === PAYER_ADDRESS_PURPOSE.REFUND ? this.socialBucketAddress : null,
        entered: this.refundEntered,
      });
    },

    /**
     * The address that goes with the payment, or null. After the service
     * turned the payment down for want of one, none is chosen for the
     * person: they pick, even the address they declined a moment ago.
     */
    refundAddress() {
      if (this.refundAwaitingPick) return null;
      return chosenRefundAddress(this.payerRule, this.refundOptions, this.refundPick);
    },

    /** The row as the sheet draws it, or null when there is none. */
    refundSheet() {
      const rule = this.payerRule;
      if (!rule.show) return null;
      return {
        purpose: rule.purpose,
        options: this.refundOptions,
        selected: this.refundAddress,
        required: rule.required,
        canDecline: rule.canDecline,
        declined: rule.canDecline && !!this.refundPick?.declined,
        problem: this.refundProblem,
        refusedAddress: this.refundRefusedAddress,
        // Who keeps the address: the till's payment partner, or the service.
        holder: rule.purpose === PAYER_ADDRESS_PURPOSE.REFUND ? MERCHANT_PROVIDER.name : this.payerServiceName(this.pendingPayment),
      };
    },

    // The pending payment's rail, in the vocabulary walletCapabilities
    // accepts — from the payload key when present, the payment type
    // otherwise. One derivation feeds both the gate and the hint.
    pendingDestinationType() {
      const p = this.pendingPayment;
      if (!p) return 'lightning';
      if (p.sparkAddress) return 'spark';
      if (p.arkadeAddress) return 'arkade';
      if (p.bitcoinAddress) return onchainAddressType(p.bitcoinAddress);
      // An invoice that names no amount is a destination of its own: not
      // every wallet that pays invoices can pay it (utils/walletCapabilities).
      if (p.type === 'lightning_invoice' && !(Number(p.amount) > 0)) return AMOUNTLESS_INVOICE;
      return p.type || 'lightning';
    },

    // ───── "Pay with" ─────
    // The wallet that pays is `sendingWalletId` (the active wallet until a
    // choice is made). Everything below reads that one id, so capability,
    // balance, fee estimate and the actual send can never disagree about who
    // is paying.

    /** Id of the wallet that pays the payment on screen. */
    payerWalletId() {
      return this.getSendingWallet()?.id || null;
    },

    /** The paying wallet's known balance in sats; null while unknown. */
    sendingWalletBalance() {
      return this.walletBalanceOf(this.payerWalletId);
    },

    /**
     * Sats the payment moves, as far as they are known: the amount live in
     * the sheet, else the fixed amount the payment carries. 0 before the user
     * has typed one (an amountless invoice) - the list then skips its balance
     * check instead of calling every wallet empty.
     */
    payingAmountSats() {
      const live = Number(this.sendSheetAmountSats) || 0;
      return live > 0 ? live : this.getFixedPaymentSats();
    },

    /**
     * Every wallet ranked for the payment on screen (active first), the
     * entries the sheet's "Pay with" field renders. The fee reserve is what is
     * KNOWN to be charged (see knownFeeReserveSats), so the list never refuses
     * a wallet the provider would accept. Empty when there is nothing to pay
     * (a redeem is a receive: no wallet "pays" it).
     */
    payingWalletEntries() {
      const p = this.pendingPayment;
      if (!p || p.type === 'lnurl_withdraw') return [];
      // A guessed fee (no route quote) is neither shown nor enforced, and
      // never held back from the balance: it could refuse a payment the
      // wallet makes.
      const knownFee = this.estimatedFeeIsGuess ? null : this.estimatedFee;
      const entries = this.rankPayingWallets(this.pendingDestinationType, this.payingAmountSats, knownFee);
      if (!this.paymentOnly || !p.sparkInvoice) return entries;
      // A sender-pinned invoice can be paid only by its intended wallet.
      // Unknown identities are checked again after connection, before sending.
      return entries.map(entry => this.sparkSenderMismatch(entry.id)
        ? { ...entry, usable: false, reason: 'spark_sender_mismatch', hint: this.sparkInvoiceProblemMessage('sender_mismatch') }
        : entry);
    },

    /**
     * Why the wallet that pays cannot pay this payment - its list entry
     * ({ name, reason, ... }) - or null when nothing stands in the way.
     * Both the commit gate and the warning banner read this one verdict.
     */
    sendingWalletBlock() {
      if (!this.pendingPayment) return null;
      const wallet = this.getSendingWallet();
      if (this.paymentOnly && !wallet) return { reason: 'unavailable' };
      // The rail check every surface shares, now asked of the wallet that pays.
      if (!canWalletPay(this.getSendingWalletType(), this.pendingDestinationType)) {
        return { name: wallet?.name || '', reason: PAYING_REASON.UNSUPPORTED_DESTINATION };
      }
      // A known shortfall is said before the slide, also with a single
      // wallet: the provider's own refusal comes after the tap and in its
      // words. Only a balance verified just now refuses: a saved or older
      // figure is being re-read (the payingWalletEntries watcher) and may
      // be behind money that arrived meanwhile.
      const entry = this.payingWalletEntries.find((w) => w.id === wallet?.id);
      if (this.paymentOnly && entry?.connectionFailed) return { ...entry, reason: 'unavailable' };
      if (!entry || entry.usable) return null;
      if (entry.reason === PAYING_REASON.INSUFFICIENT_BALANCE && this.walletStore.getDisplayBalance(entry.id).isCached) return null;
      return entry;
    },

    paymentSheetWalletCanPay() {
      if (!this.pendingPayment) return true;
      return !this.sendingWalletBlock;
    },

    /**
     * The wallet that pays is held back only by a connection that failed:
     * connecting it again can change that, so the sheet offers "Try again"
     * where there is no other wallet to choose.
     */
    sendingWalletRetryable() {
      const block = this.sendingWalletBlock;
      return block?.reason === 'unavailable' && block.connectionFailed === true;
    },

    // Spark on-chain send: mounts the L1 fee panel in the sheet's extras
    // slot and reroutes confirm to the withdrawal executor. It is the
    // paying wallet that must be Spark, not necessarily the active one.
    isSparkL1Payment() {
      return this.getSendingWalletType() === 'spark' && !!this.pendingPayment?.bitcoinAddress;
    },

    // Bare on-chain destination for the fee quote + withdrawal. The send
    // pipeline already unwraps BIP21 before building the payload; this
    // re-parse is a cheap defensive net for any future path that doesn't.
    l1DestinationAddress() {
      const raw = (this.pendingPayment?.bitcoinAddress || '').trim();
      const bip21 = parseBip21(raw);
      return bip21 ? bip21.address : raw;
    },

    // Extra commit condition for the sheet: Spark on-chain must hold a
    // settled, affordable fee quote before the slide can complete. Every
    // other payment leaves the gate open.
    /** Branta found the visible address is not the business's: stop the payment. */
    brantaTampered() {
      return !!this.pendingPayment?.brantaMismatch || this.pendingPayment?.branta?.status === BRANTA_STATUS.TAMPERED;
    },

    /** What the shown business check depends on; its watcher is the one trigger for a lookup. */
    brantaBindingKey() {
      return this.brantaReview().key(this.pendingPayment);
    },

    sendSheetCommitGate() {
      if (this.isEstimatingFee) return false;
      if (this.getSendingWalletType() === 'arkade' && this.pendingPayment?.bitcoinAddress) {
        return !!this.currentArkadeFeeQuote && !this.isEstimatingFee && !this.connectionNotice;
      }
      if (!this.isSparkL1Payment) return true;
      return !!(this.l1Fee?.ready && !this.l1Fee.insufficient);
    },

    currentArkadeFeeQuote() {
      const quote = this.arkadeFeeQuote;
      return quote && quote.walletId === this.payerWalletId
        && quote.address === this.pendingPayment?.bitcoinAddress
        && quote.amount === this.payingAmountSats ? quote : null;
    },

    /**
     * One plain line when the wallet the person expects to pay sat this
     * payment out: who pays instead, and why. The expected wallet is the one
     * on screen on Home, and the default from Settings for a contact payment.
     * It sits out when its emergency exit is running, or when it cannot reach
     * this kind of destination. Silent when the caller or the person chose
     * the wallet for a contact payment.
     */
    paymentSheetWalletNotice() {
      if (!this.pendingPayment) return '';
      if (this.paymentOnly && (this.paymentIntent?.walletId || this.sendingWalletPicked)) return '';
      const expected = this.paymentOnly
        ? this.getWalletById(this.paymentPreferences.preferredWalletId)
        : this.walletStore.activeWallet;
      const payer = this.getSendingWallet();
      if (!expected || !payer || payer.id === expected.id) return '';
      const names = { wallet: expected.name || this.$t('Wallet'), other: payer.name || this.$t('Wallet') };
      if (this.walletStore.exitingWalletIds.includes(expected.id)) {
        return this.$t('{wallet} has an emergency exit running. {other} pays this time.', names);
      }
      return canWalletPay(this.walletTypeOf(expected.id), this.pendingDestinationType)
        ? ''
        : this.$t("{wallet} can't make this payment. {other} pays this time.", names);
    },

    // A rail problem keeps the shared switch-wallet words; a balance problem
    // names the wallet and suggests another only when one can pay.
    paymentSheetWalletHint() {
      const block = this.sendingWalletBlock;
      if (!block) return '';
      if (block.reason === 'unavailable') {
        // "Choose another" only where there is one; a wallet that merely
        // failed to connect can be tried again instead.
        const canChoose = this.payingWalletEntries.some((w) => w.usable && !w.connectionFailed && w.id !== block.id);
        return canChoose || !this.sendingWalletRetryable
          ? this.$t("This wallet isn't available. Choose another wallet.")
          : this.$t("This wallet isn't available right now. Try again in a moment.");
      }
      if (block.reason === 'spark_sender_mismatch') return this.sparkInvoiceProblemMessage('sender_mismatch');
      const hasAlternative = this.payingWalletEntries.some((w) => w.usable && w.id !== block.id);
      return payingWalletHint(block, this.pendingDestinationType, this.$t.bind(this), { hasAlternative });
    },

    /**
     * A wallet held by its emergency exit: the hint ends in a link to the
     * exit's page. Not while the till is locked, where that page is closed.
     */
    paymentSheetWalletHintAction() {
      return this.sendingWalletBlock?.reason === PAYING_REASON.EXIT_RUNNING && !this.walletStore.isKioskRestricted
        ? this.$t('See the exit')
        : '';
    },

    /**
     * Adapter from a `pendingPayment` of type 'lnurl_withdraw' to the
     * sheet's normalized payload. Mirrors `paymentSheetProps` in shape
     * but tuned for the redeem verb: the recipient is the withdrawal
     * source (using its description as the display name), the via line
     * reads "Lightning · Withdrawal", and amount mode is fixed when the
     * source pre-committed an amount, range otherwise.
     */
    withdrawSheetProps() {
      if (this.withdrawReading) {
        return { reading: true, card: { name: 'Bitcoin Card', host: this.withdrawReading.host }, amount: { mode: 'free' } };
      }
      const p = this.pendingPayment;
      if (!p || p.type !== 'lnurl_withdraw') return null;

      const recipient = withdrawRecipient(p, this.$t.bind(this));
      // A card speaks for itself (logo, name, service): no rail wording.
      const card = isCardRequest(p)
        ? { name: recipient.name, host: recipient.address, pinLimit: p.pinLimit }
        : null;
      if (card) delete recipient.viaOverride;

      let amount;
      if (p.isFixedAmount) {
        amount = { mode: 'fixed', fixedSats: p.fixedAmountSats };
      } else if (p.minSats && p.maxSats && p.minSats !== p.maxSats) {
        const defaultAmount = (p.receiveAmount
          && p.receiveAmount >= p.minSats
          && p.receiveAmount <= p.maxSats)
          ? p.receiveAmount
          : null;
        amount = {
          mode: 'range',
          minSats: p.minSats,
          maxSats: p.maxSats,
          ...(defaultAmount ? { defaultAmount } : {})
        };
      } else {
        // Defensive — every spec-compliant withdraw QR carries a range
        // or a fixed amount, but if metadata is missing fall back to a
        // free input so the user isn't stuck.
        amount = { mode: 'free' };
      }

      return {
        recipient,
        amount,
        ...(card ? { card } : {}),
        // Description already lives in the recipient name; surfacing it
        // again in the description row would be redundant.
        description: '',
        commentAllowed: false
      };
    },

    /**
     * The sheet's `isSending` is true for any non-terminal status. The
     * status copy itself comes from `withdrawStatusMessage` so the user
     * sees "Generating invoice…" → "Awaiting confirmation…" rather than
     * a bare spinner.
     */
    withdrawSheetIsBusy() {
      const s = this.lnurlWithdrawStatus;
      return s !== 'idle' && s !== 'confirmed' && s !== 'error';
    },

    withdrawSheetStatus() {
      return this.withdrawSheetIsBusy ? this.withdrawStatusMessage : '';
    },
    withdrawUnavailableMessage() {
      const p = this.pendingPayment;
      if (!p || p.type !== 'lnurl_withdraw') return '';
      if (p.maxWithdrawable === 0) return this.$t('There are no funds to redeem from this request.');
      if (p.minSats > p.maxSats) return this.$t('This request cannot be redeemed in whole sats. Ask the service for a new one.');
      return '';
    },
    // Show fee estimate row only when we have actual fee data to display
    // - Spark wallet: Show when we have an estimate OR it's a free Spark transfer
    // - NWC/LNbits: Never show (no fee estimation available)
    showFeeEstimate() {
      if (!this.pendingPayment) return false;
      if (!this.walletStore.isActiveWalletSpark) return false;

      // Show "Free" for Spark-to-Spark transfers
      if (this.pendingPayment.sparkAddress) return true;

      // Show when estimating or when we have an actual estimate
      // Don't show empty row when fee is null (e.g., LNURL before invoice is fetched)
      return this.isEstimatingFee || this.estimatedFee !== null;
    },
    storeActiveWalletId() {
      return this.walletStore.activeWalletId;
    },
    /** MovedFundsLine speaks for the wallet's own money on its way back, until the person has to add it. */
    depositsForChip() {
      return this.pendingBitcoinDeposits.filter(deposit => this.bitcoinDepositsStore.needsManual(deposit)
        || !this.movedFundsStore.isReturn(this.walletStore.activeWalletId, deposit.txId));
    },
    bitcoinDepositStatus() {
      return this.depositsForChip.some(deposit => this.bitcoinDepositsStore.needsManual(deposit))
        ? 'Ready to claim' : 'Incoming';
    },

    storeBalances() {
      return this.walletStore.balances || {};
    },

    /**
     * The home balance pulses only while nothing is known for the active
     * wallet yet (the placeholder). A figure already on screen (saved last
     * time, read locally, or verified) is refreshed in place, without a
     * pulse or dimming: the balance reads as there at once, and a newer
     * figure rolls in when the refresh lands.
     */
    balanceUpdating() {
      return !!this.activeBalanceState && !this.activeBalanceState.known;
    },

    /**
     * Dim the figure only when it is known to be out of date: the last
     * refresh failed. A value that is still being re-verified reads as
     * current.
     */
    activeBalanceOutdated() {
      const state = this.activeBalanceState;
      return !!(state?.stale && state.error && !state.refreshing);
    },

    balanceNumericValue() {
      const balance = this.activeCanonicalBalance || 0;
      if (this.currentDisplayMode === 'fiat') {
        const btcAmount = balance / 100000000;
        const rate = this.walletStore.exchangeRates?.[this.walletStore.preferredFiatCurrency?.toLowerCase()];
        if (!rate) return 0;
        return btcAmount * rate;
      }
      // BIP-177: display sats as whole integers (1 bitcoin = 1 sat)
      return balance;
    },

    fiatRateMissing() {
      if (this.currentDisplayMode !== 'fiat') return false;
      const rate = this.walletStore.exchangeRates?.[this.walletStore.preferredFiatCurrency?.toLowerCase()];
      return !(rate > 0);
    },

    balanceNumberFormat() {
      if (this.currentDisplayMode === 'fiat') {
        const digits = fiatDecimals(this.preferredFiatCurrency);
        return { minimumFractionDigits: digits, maximumFractionDigits: digits };
      }
      // Both BIP-177 and legacy: whole integers with thousands grouping
      return { useGrouping: true, maximumFractionDigits: 0 };
    },

    // In a currency the sign stands where the phone's region puts it: "$1,234.50" or "1.234,50 €".
    balancePrefix() {
      if (this.currentDisplayMode === 'fiat') return fiatAffixes(this.preferredFiatCurrency).before;
      // "₿ 1,234" with a no-break space, as every other Bitcoin figure is written.
      if (this.walletStore.useBip177Format) return '₿\u00a0';
      return '';
    },

    balanceSuffix() {
      if (this.currentDisplayMode === 'fiat') return fiatAffixes(this.preferredFiatCurrency).after;
      if (this.walletStore.useBip177Format) return '';
      return '\u00a0sats';
    },
    preferredFiatCurrency() {
      return (this.walletStore.preferredFiatCurrency || 'USD').toUpperCase();
    },
    /** False for an NWC connection its wallet did not allow to read the balance. */
    activeWalletSharesBalance() {
      const wallet = this.walletStore.wallets.find((w) => w.id === this.walletStore.activeWalletId);
      return !wallet || capabilitiesOf(wallet).balance;
    },
    /** Canonical state of the active wallet (known/stale/…), or null. */
    activeBalanceState() {
      const id = this.walletStore.activeWalletId;
      return id && this.walletStore.balanceStateFor ? this.walletStore.balanceStateFor(id) : null;
    },
    /** The active wallet's canonical balance value (null when unknown). */
    activeCanonicalBalance() {
      const id = this.walletStore.activeWalletId;
      return id ? (this.walletStore.balanceStates?.[id]?.value ?? null) : null;
    },
    /**
     * Sats amount to withdraw. Two read paths feed into this:
     *   - Fixed-amount withdraws → use the LNURL-quoted `fixedAmountSats`
     *     directly (paymentAmount isn't bound for these)
     *   - Variable-amount withdraws → the PaymentConfirmSheet writes the
     *     user-entered sats into `paymentAmount` via the bridge handler,
     *     so we just parse it here.
     */
    withdrawAmountSats() {
      if (!this.pendingPayment || this.pendingPayment.type !== 'lnurl_withdraw') return 0;
      if (this.pendingPayment.isFixedAmount) return this.pendingPayment.fixedAmountSats;
      const val = parseFloat(this.paymentAmount);
      return val > 0 ? Math.floor(val) : 0;
    },
    canConfirmWithdraw() {
      if (!this.pendingPayment || this.pendingPayment.type !== 'lnurl_withdraw') return false;
      if (this.lnurlWithdrawStatus !== 'idle') return false;
      const sats = this.withdrawAmountSats;
      return Number.isSafeInteger(sats) && sats > 0
        && sats >= this.pendingPayment.minSats && sats <= this.pendingPayment.maxSats;
    },
    withdrawStatusMessage() {
      const messages = {
        'idle': '',
        'creating': this.$t('Preparing…'),
        'submitting': this.$t('Requesting funds…'),
        'monitoring': this.$t('Receiving…'),
        'confirmed': this.$t('Bitcoin received'),
        'error': this.lnurlWithdrawError || this.$t('Redeem failed')
      };
      return messages[this.lnurlWithdrawStatus] || '';
    }
  },
  async created() {
    this._paymentDisposed = false;
    this._brantaOnVisibility = () => { if (document.visibilityState !== 'visible') this._brantaReview?.stale(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._brantaOnVisibility);
    if (this.paymentOnly) {
      this._paymentIdentity = this.identityStore.nostrPubkeyHex;
      this.paymentPreferences.initialize();
      // Only saved configuration is needed to resolve a recipient. Provider
      // connections, rates and balance sync continue in parallel.
      this._walletsReady = this.walletStore.whenHydrated();
      void this.prepareContextualPayment();
      return;
    }
    this.initializeTransactionPreview();
    // Only the first home screen of a session plays the launch.
    this.launching = claimLaunch();
    // Safety net: show home (and let the launch land) after 15 s, whatever the store does.
    setTimeout(() => {
      this.showLoadingScreen = false;
    }, 15000);
    // Restore display currency from user preference
    this.currentDisplayMode = this.walletStore.defaultDisplayCurrency || 'bitcoin';
    this.addressBookStore.initialize();
    // LUD-14 vouchers: load what is saved so the Receive sheet can offer a
    // half-spent withdraw link the moment it opens. Cheap and idempotent.
    this.withdrawVouchersStore.initialize().catch(() => {});
    // Hydrate the Identity store so the header avatar paints with the
    // right gradient (and the backup-pip with the right state) on first
    // mount. Idempotent and cheap.
    await this.identityStore.hydrate();
    // A bucket balance is one actionable item, regardless of how many quotes
    // made it up. Refresh it on the actual home screen so the small +1 cue is
    // current before the user visits Identity or Get paid.
    this.socialBucketStore.hydrate({ pubkey: this.identityStore.nostrPubkeyHex }).then(() => (
      this.socialBucketStore.sync({ identityStore: this.identityStore })
    )).catch(() => {});

    // NFC capability for the "NFC ready" badge. Fire-and-forget — never blocks
    // the wallet load, and stays false on web/PWA (no NFC there).
    isNfcAvailable().then((ok) => { this.nfcReady = ok; }).catch(() => {});
    // Payments handed over from outside this page (deep link, NFC)
    // wait for the wallets to be loaded and connected, never for this page's
    // fresh sync, rates and history: a Spark sync that stalls (up to 20 s per
    // try) must not leave the confirm sheet unopened.
    this._walletsReady = this.walletStore.initialize();
    this._walletsSettled = false;
    Promise.resolve(this._walletsReady).catch(() => {}).then(() => { this._walletsSettled = true; });
    this.initializeWallet();
    // Check if existing Spark wallets need one-time PIN migration
    this.$watch(() => this.walletStore.needsPinMigration, (needs) => {
      if (needs) this.showMigrationDialog = true;
    }, { immediate: true });
    // Drain any buffered deep-link / NFC payment intent. Boot files write to
    // walletStore.pendingDeepLink instead of using a transient event so that
    // intents arriving before this component mounts are never lost. The
    // watcher fires immediately with the current value, then reactively on
    // any subsequent write while we are mounted. We clear the buffer before
    // processing so a remount does not double-process.
    this.$watch(
      // The busy flags are watched too, so a link that waited is taken up
      // as soon as the payment before it is over.
      () => [this.walletStore.pendingDeepLink, this.paymentFlow.active, this.isSendingPayment, this.brantaConfirming],
      ([paymentData, contextualPaymentActive]) => {
        // Keep external intake buffered until the current task has ended: a
        // contact payment, or a payment that is being confirmed or sent.
        if (contextualPaymentActive || this.sendInFlight()) return;
        if (!paymentData || paymentData.target === 'kiosk') return;
        this.walletStore.pendingDeepLink = null;
        // Dispatch once the wallets are ready: a cold-start intent can
        // arrive before providers are connected, and the NWC/LNbits
        // resolution paths need the active wallet in place. Same readiness
        // gate the route-query handoff uses.
        Promise.resolve(this._walletsReady)
          .catch(() => {})
          .then(() => {
            if (this._paymentDisposed) return;
            if (this.paymentFlow.active || this.sendInFlight()) {
              if (!this.walletStore.pendingDeepLink) this.walletStore.pendingDeepLink = paymentData;
              return;
            }
            return this.onPaymentDetected(paymentData);
          });
      },
      { immediate: true }
    );
    // A screen asked for from outside the app: a Quick Settings tile or a
    // launcher shortcut (services/openActionIntake.js). Drained like a deep
    // link, then opened as soon as the app lock is passed (openWhenUnlocked).
    this.$watch(
      () => this.walletStore.pendingOpenAction,
      (action) => {
        if (!action) return;
        this.walletStore.pendingOpenAction = null;
        this.openWhenUnlocked(action)
          .catch((err) => console.warn('[open-action] Could not open the screen:', err?.message || err));
      },
      { immediate: true }
    );
  },
  beforeUnmount() {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._brantaOnVisibility);
    this._paymentDisposed = true;
    this._preparationAttempt = (this._preparationAttempt || 0) + 1;
    clearTimeout(this._preparationSlowTimer);
    this._stopDeliveryPoll();
    this._transactionPreview?.dispose();
    clearTimeout(this._nwcWaitTimer);
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
    }
    if (this.qrScanner) {
      this.qrScanner.destroy();
    }
    // Stop L1 Bitcoin deposit polling
    this.stopBitcoinDepositPolling();
    // Stop withdraw monitor if active
    this.stopWithdrawMonitor();
    // Stop merchant countdown if active
    this.stopMerchantCountdown();
    // Abort any in-flight Branta lookup
    this.cancelBrantaLookup();
  },
  watch: {
    showReceiveModal(open) {
      if (open) logSupport('action', 'info', 'Receive screen opened');
    },
    brantaBindingKey: {
      handler() { void this.brantaReview().run(this.pendingPayment); },
      flush: 'sync',
    },
    // A cleared error clears its label with it, whoever cleared it.
    sendResolveError(message) {
      if (!message) this.sendResolveSource = '';
    },
    // A voucher or card redeem ends here either way: its outcome is felt.
    lnurlWithdrawStatus(status) {
      if (status === 'confirmed') haptics.success();
      else if (status === 'error') haptics.error();
    },
    isSendingPayment(sending) {
      if (this.paymentOnly && this.paymentFlow.stage !== 'choosing-default') this.paymentFlow.setStage(this.paymentIntent.id, sending ? 'sending' : (this.sendDidSucceed || this.showSendSuccess || this.showSaveContactDialog ? 'complete' : 'ready'));
      clearTimeout(this._nwcWaitTimer);
      this.nwcSendWaiting = false;
      if (sending && this.getSendingWalletType() === 'nwc') {
        this._nwcWaitTimer = setTimeout(() => { this.nwcSendWaiting = this.isSendingPayment; }, 5000);
      }
    },
    activeCanonicalBalance: {
      handler: 'updateSecondaryValue',
      immediate: true
    },
    'walletStore.preferredFiatCurrency': 'updateSecondaryValue',
    'walletStore.exchangeRates': 'updateSecondaryValue',

    /**
     * The Receive modal's "Redeem" button stashes the user's intended amount
     * in `pendingWithdrawTargetSats` and opens the redeem scanner so the
     * redeem sheet can pre-fill it once the withdraw QR is scanned. If the
     * scanner is dismissed without a scan, drop the stash so it can't
     * pre-fill a later, unrelated withdraw. (Ordering is safe on a real
     * scan: the scanned-emit chain reads and clears the stash synchronously
     * in onPaymentDetected before this queued watcher runs.)
     */
    showRedeemScanner(open) {
      if (!open) this.pendingWithdrawTargetSats = null;
    },

    /**
     * When any deposit-claim flow finishes (auto-claim here, or the
     * manual sheet inside L1BitcoinReceive) the wallet store bumps
     * `depositsRefreshSignal`. Re-fetch immediately so the home-screen
     * "Ready to claim" banner clears in step with the receive sheet,
     * not 30s later on the next poll tick.
     */
    'walletStore.depositsRefreshSignal'() {
      if (this.paymentOnly) return;
      if (this.walletStore.lastDepositsRefreshWalletId !== this.walletStore.activeWalletId) return;
      this.pendingBitcoinDeposits = this.pendingBitcoinDeposits.filter(d => !this.walletStore.isDepositClaimed(d.txId, d.outputIndex));
      this.checkPendingBitcoinDeposits();
      this.updateWalletBalance();
    },

    /**
     * Refresh the last-transaction card whenever the active wallet
     * changes (the switcher sheet, a removal, a newly added wallet).
     * Flip the skeleton back on briefly so the card feels responsive
     * to the switch rather than silently swapping its contents.
     */
    /** A restore found more of the phrase's wallets in the background: say so once. */
    'walletStore.sparkDiscoveryFound'(found) {
      if (this.paymentOnly) return;
      if (found?.count) {
        this.$q.notify({
          type: 'positive',
          message: found.count === 1
            ? this.$t('Found 1 more wallet from your recovery phrase')
            : this.$t('Found {count} more wallets from your recovery phrase', { count: found.count }),
        });
      }
      if (found?.unchecked) {
        this.$q.notify({
          type: 'warning',
          message: this.$t('Some wallets from your recovery phrase could not be checked'),
          caption: this.$t('Adding a Spark wallet in Settings looks for them again.'),
          timeout: 7000,
        });
      }
    },

    'walletStore.activeWalletId'(next, prev) {
      if (this.paymentOnly) return;
      this.bitcoinDepositRead++;
      this.pendingBitcoinDeposits = [];
      this.checkPendingBitcoinDeposits();
      if (next === prev) return;
      // The synchronous preview-context watcher invalidates reads before
      // another wallet can paint, including A -> B -> A switches.

    },

    currentDisplayMode: {
      handler: 'updateSecondaryValue',
      immediate: true
    },

    /**
     * Merchant countdown bookkeeping — starts when a merchant payment is
     * about to be confirmed, stops on close. We watch `showSendSheet`
     * because merchant payments (SA retail QR) now route through the
     * shared confirm sheet rather than the legacy dialog.
     */
    showSendSheet(open) {
      if (open) logSupport('action', 'info', 'Send screen opened');
      if (open && this.pendingPayment?.merchant) {
        this.startMerchantCountdown();
      } else {
        this.stopMerchantCountdown();
      }
      // A refund address is chosen for one payment, never remembered.
      this.resetRefundAddress();
      if (!open) {
        this.sendDenomination = 'sats';
      }
    },


    /**
     * Re-estimate fees whenever the payment payload or the entered amount
     * changes. PaymentConfirmSheet reads `estimatedFee` / `isEstimatingFee`
     * via `paymentSheetProps.feeEstimate` and renders the row from there.
     */
    pendingPayment: [
      {
        handler: 'updateFeeEstimate',
        immediate: true,
        deep: true
      },
      // Another payment on the sheet (a deep link or a tap can replace it
      // while it is open): its refund row starts from nothing, so a pick, a
      // decline or a refusal never carries over. Nor does the line that
      // said why the previous one came back for review.
      'resetRefundAddress',
      function (next, before) {
        this.reviewNotice = '';
        // Home: the amount, note and currency typed for the payment before
        // are not this one's. A contact payment keeps what was typed while
        // its details were still being made ready.
        if (this.paymentOnly || !next || !before || next === before || !this.showSendSheet) return;
        this.$nextTick(() => {
          if (this.pendingPayment === next && this.showSendSheet) this.$refs.sendSheetRef?.resetForFreshOpen?.();
        });
      },
    ],

    paymentAmount: {
      handler: 'updateFeeEstimate',
      immediate: true
    },

    /**
     * "Pay with": another paying wallet has its own fee story (only Spark
     * wallets can estimate), so the estimate is redone for it. Capability and
     * balance need no watcher - they are computed from the same id.
     */
    sendingWalletId: 'updateFeeEstimate',
    sendSheetAmountSats: 'updateFeeEstimate',

    /**
     * "Pay with" judges every wallet by its balance, so their figures are
     * refreshed once when a payment opens: only those not known to be
     * current, and never the one already being read.
     */
    'payingWalletEntries.length'(count, before) {
      if (!count || before) return;
      for (const { id } of this.payingWalletEntries) {
        const shown = this.walletStore.getDisplayBalance(id);
        if (shown.refreshing || (shown.known && !shown.isCached)) continue;
        this.walletStore.refreshBalance(id).catch(() => {});
      }
    },

    /** A rule moved money: say what and where, briefly. Failures speak on the Home line. */
    autoWithdrawResult(result) {
      if (this.paymentOnly) return;
      if (!result) return
      this.$q.notify({
        type: 'positive',
        message: this.$t('Moved {amount}', { amount: formatSats(result.amount, { bip177: this.walletStore.useBip177Format }) }),
        caption: transferCaption(result, { t: this.$t.bind(this), wallets: this.walletStore.wallets }),
        timeout: 4000
      })
      useAutoWithdrawStore().lastResult = null
    },
    showSendSuccess(open) {
      if (this.paymentOnly && open) this.paymentFlow.setStage(this.paymentIntent.id, 'complete');
    },
    showSaveContactDialog(open, before) {
      if (this.paymentOnly && before && !open && !this.showSendSuccess && !this.prepareDefaultWalletPrompt()) this.returnAfterPayment();
    },
  },
  methods: {
    onReceiveInvoiceCreated() {
      logSupport('receive', 'info', 'Invoice created');
    },

    async applyKioskWithdrawalMax() {
      if (this.isSendingPayment || this.paymentIntent?.context !== 'kiosk-withdraw') return;
      const walletId = this.getSendingWallet()?.id;
      const intentId = this.paymentIntent.id;
      try {
        await this.walletStore.refreshBalance(walletId);
        if (this.isSendingPayment || !this.paymentFlow.isCurrent(intentId) || this.getSendingWallet()?.id !== walletId) return;
        if (this.kioskWithdrawalMax !== null) this.$refs.sendSheetRef?.setAmountSats(this.kioskWithdrawalMax);
      } catch { this.$q.notify({ type: 'negative', message: this.$t('Could not refresh the balance. Try again.') }); }
    },
    /**
     * A payment is being confirmed or sent (the business check before the
     * slide commits, the confirm itself, the wallet's send). From here to
     * its result nothing may take its place on the sheet.
     */
    sendInFlight() {
      return !!(this.isSendingPayment || this.brantaConfirming || this._sendConfirming);
    },

    isPaymentIdentityCurrent() {
      return !this.paymentOnly || this._paymentIdentity === this.identityStore?.nostrPubkeyHex;
    },
    isContextualAttemptCurrent(attempt = this._preparationAttempt) {
      return !this._paymentDisposed && attempt === this._preparationAttempt
        && this.paymentFlow.isCurrent(this.paymentIntent?.id)
        && !this.paymentIntent?.signal?.aborted;
    },

    // The sheet is already open before any provider work starts. Each retry
    // owns a new lease: neither a late callback nor a superseded tap may paint.
    async prepareContextualPayment() {
      if (!this.paymentOnly || this.isSendingPayment) return;
      const attempt = this._preparationAttempt = (this._preparationAttempt || 0) + 1;
      this.preparationState = 'preparing';
      this.preparationError = '';
      this.preparationRetryable = true;
      this.preparationSlow = false;
      this.sendResolveError = '';
      this._sendResolveFinal = false;
      this.paymentFlow.setStage(this.paymentIntent.id, 'preparing');
      clearTimeout(this._preparationSlowTimer);
      this._preparationSlowTimer = setTimeout(() => {
        if (this.isContextualAttemptCurrent(attempt)) this.preparationSlow = true;
      }, 8000);
      try {
        await this._walletsReady;
        if (!this.isContextualAttemptCurrent(attempt)) return;
        // A default wallet that is no longer on this phone is Automatic again.
        this.paymentPreferences.forgetMissing(settledWalletIds(this.walletStore));
        const intent = this.paymentIntent;
        let resolved = intent;
        if (typeof intent.resolve === 'function') {
          try {
            resolved = await intent.resolve({ signal: intent.signal });
          } catch (error) {
            // The surface that handed the payment over knows what its own
            // lookup failed on, and whether asking again can help.
            if (this.isContextualAttemptCurrent(attempt)) this.finishContextualPreparation(false, this.describePreparationError(error));
            return;
          }
        }
        if (!this.isContextualAttemptCurrent(attempt)) return;
        const target = { ...intent, ...resolved };
        if (!target.address) throw new Error('Missing destination');
        const types = { spark: 'spark_address', arkade: 'arkade_address', bitcoin: 'bitcoin_address', silent_payment: 'silent_payment', lightning: 'lightning_address', lnurl: 'lnurl', invoice: 'lightning_invoice', nostr: 'nostr_identifier' };
        await this.onPaymentDetected({
          // Keep parsed request amounts and verification parameters from the
          // shared destination chooser; these remain subject to its pipeline.
          ...(target.context === 'kiosk-withdraw' ? target.paymentData : {}),
          type: types[target.addressType] || 'lightning_address', data: target.address,
          contactName: target.name || null, paymentOnly: true,
          sendingWalletId: target.walletId || null,
          ...(target.context ? { paymentContext: target.context } : {}),
          ...(target.contactId ? { paymentContactId: target.contactId } : {}),
          prefill: { amountSats: target.amountSats || 0, note: target.note || '', payout: target.payout || null },
          ...(target.addressType === 'invoice' ? { firstParty: true } : {}),
          ...(target.repeat ? { repeat: true } : {}),
        });
      } catch {
        if (this.isContextualAttemptCurrent(attempt)) this.finishContextualPreparation(false);
      }
    },

    /** What the handing-over surface says about its own failed lookup, if anything. */
    describePreparationError(error) {
      try {
        const failure = this.paymentIntent?.describeError?.(error);
        return failure && typeof failure.message === 'string' && failure.message ? failure : null;
      } catch {
        return null;
      }
    },

    /**
     * Preparation ended. A failure says its own reason when it has one, and
     * offers another try only where trying again can change the answer.
     * @param {boolean} resolved
     * @param {{ message?: string, retryable?: boolean }|null} [failure]
     */
    finishContextualPreparation(resolved, failure = null) {
      if (!this.isContextualAttemptCurrent()) return;
      clearTimeout(this._preparationSlowTimer);
      this.preparationSlow = false;
      this.preparationState = resolved ? 'ready' : 'error';
      this.preparationError = resolved ? '' : failure?.message || this.$t("Please try again in a moment.");
      this.preparationRetryable = resolved || failure?.retryable !== false;
      this.paymentFlow.setStage(this.paymentIntent.id, this.preparationState);
    },

    canOfferDefaultWallet() {
      return this.paymentOnly && this.isContextualAttemptCurrent() && this.isPaymentIdentityCurrent()
        && this.paymentPreferences.shouldPrompt && this.defaultWalletCandidate
        && this.walletStore.wallets.length > 1 && !!this.getWalletById(this.defaultWalletCandidate.id);
    },

    prepareDefaultWalletPrompt() {
      if (!this.canOfferDefaultWallet()) return false;
      this.awaitingDefaultWalletPrompt = true;
      this.paymentFlow.setStage(this.paymentIntent.id, 'choosing-default');
      // A route/identity/lock change recorded during settlement cancels here.
      return this.paymentFlow.isCurrent(this.paymentIntent.id);
    },

    onSendFollowupHidden() {
      if (!this.awaitingDefaultWalletPrompt || this.showSaveContactDialog || this.showSendSuccess) return;
      this.awaitingDefaultWalletPrompt = false;
      if (!this.canOfferDefaultWallet()) { this.returnAfterPayment(); return; }
      this.walletPreferenceError = '';
      this.showDefaultWalletPrompt = true;
    },

    dismissDefaultWalletPrompt() {
      if (!this.showDefaultWalletPrompt || !this.isContextualAttemptCurrent()) return;
      this.paymentPreferences.dismissPrompt();
      this.showDefaultWalletPrompt = false;
    },

    /** Tapped away without answering: nothing is decided, the offer may come again. */
    postponeDefaultWalletPrompt() {
      if (!this.showDefaultWalletPrompt) return;
      this.showDefaultWalletPrompt = false;
    },

    savePaymentWalletPreference(walletId) {
      if (!this.showDefaultWalletPrompt || !this.canOfferDefaultWallet() || walletId !== this.defaultWalletCandidate.id) return false;
      const saved = this.paymentPreferences.setPreferred(walletId);
      this.walletPreferenceError = saved ? '' : this.$t("Couldn't save this choice. Try again.");
      if (saved) this.showDefaultWalletPrompt = false;
      return saved;
    },
    onAppLogoClick() {
      if (this.updateStore.stage) {
        this.updateStore.openSheet();
        return;
      }
      this.$router.push('/about');
    },

    /**
     * Recognize the consumer wallet behind a Lightning Address / LNURL so the
     * confirm sheet can show its real logo + the username instead of a generic
     * "LNURL payment" placeholder. Backfall only — the caller applies it after
     * a saved contact and a payout-service match, never over them.
     *
     * Handles both entry shapes the send pipeline produces:
     *   - a typed/scanned Lightning Address -> domain + handle split on "@"
     *   - a raw LNURL (incl. an address already resolved to one) -> decode to
     *     the lnurlp endpoint, then read the host (+ the handle from the
     *     .../lnurlp/<handle> path segment).
     *
     * @returns {{ brand: {name, logo}, handle: string|null, address: string|null } | null}
     */
    resolveWalletBrand(p) {
      if (!p) return null;

      // Lightning Address: cleanest source — both parts are in the string.
      if (typeof p.lightningAddress === 'string' && p.lightningAddress.includes('@')) {
        const at = p.lightningAddress.lastIndexOf('@');
        const brand = matchWalletBrand(p.lightningAddress.slice(at + 1));
        return brand
          ? { brand, handle: p.lightningAddress.slice(0, at), address: p.lightningAddress }
          : null;
      }

      // Raw LNURL (e.g. a scanned QR): decode to the lnurlp URL and read its
      // host. A Lightning Address resolved upstream lands here too, so the
      // .well-known/lnurlp/<handle> path still yields the username.
      if (p.type === 'lnurl' || p.type === 'lnurl_pay') {
        const encoded = p.lnurl || (typeof p.data === 'string' ? p.data : '');
        if (!encoded) return null;
        let host;
        let handle = null;
        try {
          const url = new URL(this.decodeLNURL(encoded));
          host = url.hostname;
          const segs = url.pathname.split('/').filter(Boolean);
          const i = segs.lastIndexOf('lnurlp');
          if (i >= 0 && segs[i + 1]) handle = decodeURIComponent(segs[i + 1]);
        } catch {
          return null;
        }
        const brand = matchWalletBrand(host);
        if (!brand) return null;
        // Reconstruct the clean address for the tap-to-reveal row; fall back to
        // the raw encoded string when the endpoint carried no handle.
        const address = handle ? `${handle}@${host.toLowerCase()}` : null;
        return { brand, handle, address };
      }

      return null;
    },

    /**
     * Build the recipient identity for a Nostr-native address (npub.cash & co.,
     * behind an address. Two sources feed it:
     *   - the address local part is itself an npub (npub.cash), or
     *   - we paid a bare npub/nprofile and carried the pubkey + profile here.
     * Precedence, most-personal first:
     *   1. a saved contact matched by pubkey — their name + avatar
     *   2. the resolved Nostr profile — name + avatar (from p.nostrProfile,
     *      set by the send-time resolve or runNostrRecipientEnrichment)
     *   3. a tidy truncated npub over the provider logo — the instant baseline.
     *
     * @param {object} p        the pending payment (carries p.nostrProfile)
     * @param {string} pubkey   the person's hex pubkey
     * @param {string} npub     their npub (for the truncated baseline)
     * @param {string} address  what the reveal row shows (lud16 / npub / lnurl)
     * @param {{name: string, logo: string}|null} brand  provider brand, or null
     */
    buildNostrPersonRecipient(p, pubkey, npub, address, brand) {
      // A Nostr friend the user already saved wins — matched by pubkey, not by
      // this address (their saved address is usually a different lud16).
      const contact = this.addressBookStore.findContactByPubkey(pubkey);
      if (contact) {
        return this.recipientFromContact(contact, {
          fallbackName: shortenNpub(npub),
          fallbackColor: '#3B82F6',
          addressType: 'lightning',
          address,
        });
      }
      // Otherwise: the live profile avatar, else the provider brand logo, else
      // the Nostr ostrich — so a profile-less npub still reads as a Nostr
      // identity rather than a bare 'N' initial.
      const prof = p.nostrProfile;
      const picture = (prof && prof.picture) || '';
      const usingBrandLogo = !picture && !!brand;
      return {
        name: profileDisplayName(prof) || shortenNpub(npub),
        color: '#3B82F6',
        addressType: 'lightning',
        logoUrl: picture || (brand ? brand.logo : '/nostr/nostr.png'),
        logoContain: usingBrandLogo && brand.logoContain === true,
        logoInset: usingBrandLogo ? (brand.logoInset || '') : '',
        logoBg: usingBrandLogo ? (brand.logoBg || '') : '',
        walletBrand: brand ? brand.name : '',
        address,
      };
    },

    /**
     * Thin wrapper around the Nostr resolver used by the NIP-05 fallback:
     * returns the resolved {kind, address, pubkey, npub, profile} or null on any
     * failure, so a miss simply leaves the original Lightning-address path
     * untouched (no error surfaced — the address genuinely just didn't resolve).
     */
    async resolveNostrTarget(input) {
      try {
        // Bounded so the NIP-05 fallback (nostr.json + kind:0 fetch) can't leave
        // the Send sheet resolving indefinitely.
        return await resolveNostrLightningTarget(input, { timeoutMs: 8000 });
      } catch {
        return null;
      }
    },

    /**
     * Surface a send-resolution failure (a destination that didn't resolve).
     * From the open Send sheet we show it inline in the field so the user can
     * fix the input without leaving; otherwise (deep link, etc.) we fall back
     * to the global error dialog. The caller has already set `resolved = false`.
     */
    failSendResolution(message, fromField, dialogOpts = {}) {
      // A service's own words keep their label ("Reported by the
      // recipient"), inline and in the dialog alike.
      const attribution = dialogOpts.attribution || '';
      if (fromField) {
        this.sendResolveError = message;
        this.sendResolveSource = attribution;
        // Asking again cannot change what this destination is.
        this._sendResolveFinal = dialogOpts.retryable === false;
      } else {
        // A service's words keep their label; anything else is BuhoGO's own sentence.
        const error = attribution ? counterpartyError(message, message) : ownWordsError(message);
        this.walletStore.showPaymentError(error, {
          context: dialogOpts.context || 'payment',
          route: dialogOpts.route || 'Payment dispatch',
          t: this.$t.bind(this),
        });
      }
    },

    /**
     * User-facing copy for a Spark invoice that cannot be paid. Shared by
     * the resolve-time check (before the sheet opens) and the pay-time
     * re-check (the sheet may have outlived the expiry, and sender pinning
     * is only final against the connected wallet).
     */
    sparkInvoiceProblemMessage(problem) {
      switch (problem) {
        case 'expired':
          return this.$t('This payment request has expired. Ask for a new one.');
        case 'token_invoice':
          return this.$t('This request is for a token. Ask the recipient for a Bitcoin payment request.');
        case 'sender_mismatch':
          return this.$t('This payment request is reserved for a different wallet.');
        case 'sender_unknown':
          return this.$t('Unlock your Spark wallet first, then try this payment request again.');
        default:
          return this.$t('This payment code cannot be read.');
      }
    },

    /**
     * Resolve the real Nostr profile (name + avatar) behind an npub.cash-style
     * address and patch it onto the live payment, so the confirm sheet upgrades
     * from "Cashu + npub1abc…" to the actual person a moment after it opens.
     *
     * Fire-and-forget, like the business check: it can never block or
     * break the send, every failure path resolves to "keep the baseline", and
     * an identity guard stops a late result from landing on a different payment.
     */
    runNostrRecipientEnrichment(payment) {
      try {
        if (!payment) return;
        const brand = this.resolveWalletBrand(payment);
        if (!brand) return; // only providers we'd actually brand (npub.cash …)
        const ids = npubFromLightningAddress(payment.lightningAddress || brand.address);
        if (!ids) return;
        // Already a saved contact? The sheet shows them from the local cache —
        // no need to hit the relays at all.
        if (this.addressBookStore.findContactByPubkey(ids.pubkey)) return;

        const token = payment; // identity guard, same as Branta
        fetchProfile(ids.pubkey, { timeoutMs: DEFAULT_FETCH_TIMEOUT_MS })
          .then((event) => {
            if (!event) return;
            if (this.pendingPayment !== token) return;
            const profile = parseProfileContent(event);
            const name = profileDisplayName(profile);
            const picture = sanitizeImageUrl(profile.picture);
            // The sheet only reads profile fields, but post-payment contact
            // saving also needs the verified event and canonical identity.
            this.pendingPayment.nostrPubkey = ids.pubkey;
            this.pendingPayment.nostrNpub = ids.npub;
            this.pendingPayment.nostrProfileEvent = event;
            this.pendingPayment.nostrRelayHints = [];
            this.pendingPayment.nostrProfile = { ...profile, name, picture };
          })
          .catch(() => { /* never surfaces; baseline stays */ });
      } catch {
        // Defensive: enrichment must never disrupt the payment path.
      }
    },

    /**
     * Build a PaymentConfirmSheet recipient payload from a saved
     * address-book contact, falling back to the supplied defaults
     * when no contact is found. Threads the Nostr `picture` field
     * through the sheet's existing `logoUrl` slot so the real
     * avatar appears on the Send-to screen — same plumbing the
     * merchant QR flow uses.
     */
    paymentDetailsFor(payment, recipient) {
      const p = payment || {};
      // Plain words: what was scanned is named by the label of its own row
      // ("Payment request", "Payment link", "Payment address", "Address").
      // A network is named only where it decides what a person can do: an
      // address that only wallets of its kind can pay, and a payment on the
      // Bitcoin network itself.
      let networkLabel = '', address, addressLabel;
      if (p.sparkInvoice || p.sparkAddress) {
        networkLabel = this.$t('Spark');
        address = p.sparkInvoice || p.sparkAddress;
        addressLabel = this.$t(p.sparkInvoice ? 'Payment request' : 'Address');
      } else if (p.arkadeAddress) {
        networkLabel = this.$t('Arkade'); address = p.arkadeAddress;
      } else if (p.bitcoinAddress) {
        networkLabel = this.$t('Bitcoin'); address = p.bitcoinAddress;
        // Only the details name the kind: everywhere else it is a Bitcoin payment.
        if (onchainAddressType(address) === 'silent_payment') addressLabel = this.$t('Silent payment address');
      } else if (p.lightningAddress) {
        address = p.lightningAddress; addressLabel = this.$t('Payment address');
      } else if (p.lnurl || p.type === 'lnurl' || p.type === 'lnurl_pay') {
        address = p.lnurl || p.data; addressLabel = this.$t('Payment link');
      } else {
        address = p.invoice || p.data; addressLabel = this.$t('Payment request');
      }
      const metadata = [];
      if (recipient?.lnService?.hint) metadata.push({ label: this.$t('Details'), value: recipient.lnService.hint });
      if (recipient?.walletBrand) metadata.push({ label: this.$t('Wallet'), value: recipient.walletBrand });
      if (p.sparkInvoice && p.sparkAddress) metadata.push({ label: this.$t('Recipient address'), value: p.sparkAddress });
      if (typeof p.rawInput === 'string' && /^bitcoin:/i.test(p.rawInput) && p.rawInput !== address) {
        metadata.push({ label: this.$t('Payment request'), value: p.rawInput });
      }
      const expiresAt = p.sparkInvoiceExpiresAt || p.invoiceExpiresAt;
      if (Number.isFinite(expiresAt) && expiresAt > 0) {
        const locale = typeof this.$i18n?.locale === 'string' ? this.$i18n.locale : undefined;
        metadata.push({ label: this.$t('Expires'), value: new Date(expiresAt).toLocaleString(locale) });
      }
      return {
        networkLabel, address: typeof address === 'string' ? address : '',
        addressLabel: addressLabel || this.$t('Address'),
        description: p.description || p.defaultDescription || p.prefill?.note || '',
        metadata,
      };
    },

    recipientFromContact(contact, fallback) {
      if (!contact) {
        return {
          name: fallback.fallbackName,
          color: fallback.fallbackColor,
          // Anonymous rail destinations carry the ₿ glyph instead of a
          // letter initial — one Bitcoin identity across every send.
          ...(fallback.fallbackInitial ? { initial: fallback.fallbackInitial } : {}),
          addressType: fallback.addressType,
          address: fallback.address,
          matchedContact: false,
        };
      }
      const nostrPicture = typeof contact.nostr_profile?.picture === 'string'
        ? contact.nostr_profile.picture.trim()
        : '';
      const service = !!contact.service || contact.addressType === 'lnurl';
      const serviceLogo = service ? this.serviceImagesStore?.get(contact.address || contact.lightningAddress) : '';
      const safeLogoUrl = serviceLogo || (/^(https?:|data:image\/)/i.test(nostrPicture) ? nostrPicture : '');
      return {
        name: contact.name || fallback.fallbackName,
        color: contact.color || fallback.fallbackColor,
        logoUrl: safeLogoUrl,
        // Matched contact without a picture: the sheet renders the monoline
        // silhouette (same mark ContactAvatar shows everywhere else) — the
        // colored-initial circles are retired.
        silhouette: !safeLogoUrl && !service,
        service,
        addressLabel: fallback.addressType === 'lnurl' ? lnurlDomain(fallback.address) : '',
        addressType: fallback.addressType,
        address: fallback.address,
        matchedContact: true,
      };
    },

    goToBackup() {
      this.$router.push('/security');
    },

    /**
     * The clipboard strip's Use.
     *
     * The destination is already chosen, so the Send sheet has nothing to
     * ask: raising it only to fill its field, show "Fetching…" and drop it
     * again made the user watch three surfaces cycle for one tap. We
     * resolve straight from Home instead — the strip carries the wait in
     * place (clipboardResolving) and the confirm sheet is the only thing
     * that opens.
     *
     * The Send sheet is still the home for anything that needs a human:
     * a string these rails can't route on their own (wrapped address
     * requests, a wallet switched under the offer) is handed to it as a
     * paste, and a destination that fails to resolve reopens it with the
     * text and the reason inline, where fixing it belongs.
     */
    async useClipboardDestination(text) {
      // One destination resolves at a time: a lookup the Send sheet started
      // carries on after the sheet closes, and its confirm sheet is next.
      if (this.clipboardResolving || this.sendResolving) return;
      if (offerAddressRequest(text, { t: this.$t.bind(this) })) return;

      const payload = this.clipboardPaymentPayload(text);
      if (!payload) {
        this.showSendModal = true;
        this.$nextTick(() => this.$refs.sendModal?.useDestination(text));
        return;
      }

      this.sendResolveError = '';
      this.clipboardResolving = true;
      try {
        await this.onPaymentDetected(payload);
      } finally {
        this.clipboardResolving = false;
      }
      // Didn't resolve: the sheet takes over, carrying both the string and
      // the reason (onPaymentDetected reported it inline — see fromField).
      if (this.sendResolveError) {
        const message = this.sendResolveError;
        const source = this.sendResolveSource;
        this.sendResolveError = '';
        this.showSendModal = true;
        this.$nextTick(() => {
          this.$refs.sendModal?.revealFailed(text, message);
          this.sendResolveSource = source;
        });
      }
    },

    /**
     * Turn a copied destination into the payload onPaymentDetected takes,
     * or null when these rails can't route it on their own.
     *
     * Mirrors the Send field's own pre-dispatch steps — payout phone number
     * first (its digits would otherwise be read as something else), then
     * the BIP21 / wrapper unwrap, a bare Nostr key, and the capability
     * guard — so the strip reaches the confirm sheet by exactly the rails
     * a paste would take, minus the sheet. Anything else returns null and
     * the sheet resolves it the long way, which keeps the rarer shapes
     * (a wrapped address request) on one code path.
     */
    clipboardPaymentPayload(text) {
      const rawInput = (text || '').trim();
      if (!rawInput) return null;
      const walletType = this.walletStore.activeWalletType;

      // A mobile number in a payout country, as digits or a `tel:` link, is
      // a fiat payout: resolve it to its provider Lightning address before
      // any other classifier sees the digits. One valid in more than one
      // country goes to the sheet, which asks which: a payout to the wrong
      // country cannot be undone.
      const phone = recognizePhoneNumber(rawInput);
      if (phone?.ambiguous) return null;
      if (phone) return { data: phone.lightningAddress, type: 'lightning_address', rawInput };

      const { cleaned, bip21 } = normalizeDestination(rawInput, walletType);
      if (!cleaned) return null;
      const data = isLightningAddressShared(cleaned) ? lightningAddressCase(cleaned) : cleaned;

      // Bare npub / nprofile: onPaymentDetected resolves the profile to its
      // Lightning target and carries the person onto the confirm sheet.
      const nostrKind = classifyIdentifier(data);
      if (nostrKind === 'npub' || nostrKind === 'nprofile') {
        return { data, type: 'nostr_identifier', rawInput, paymentOnly: true };
      }

      const type = classifyDestination(data, walletType);
      if (type === 'unknown' || type === 'address_request') return null;
      if (!canWalletPay(walletType, type)) return null;
      return { data, type, rawInput, ...(bip21 ? { bip21 } : {}) };
    },

    async openWalletManagement() {
      if (this.showWalletSwitcher) return; // Prevent double-open
      this.showWalletSwitcher = true;

      // Refresh every wallet's balance; the store marks each refresh, which
      // the sheet shows (utils/balanceState.js). Spark wallets all stay
      // connected (#285), so each refreshes through the lifecycle; other
      // wallets through the store.
      await Promise.allSettled(
        this.walletStore.wallets.map((w) => (w.type === 'spark'
          ? this.walletStore.reconcileSpark([w.id], 'user')
          : this.walletStore.refreshWalletData(w.id))),
      );
    },

    /**
     * Handle batch send completion
     */
    handleBatchCompleted(_results) {
      // BatchSendModal step 5 already presents the full success
      // surface (checkmark + total + per-recipient failure list).
      // A trailing parent toast on top of that would be redundant
      // chrome — the user has already seen the canonical result.
      // Kept as a hook in case future flows need to react after a
      // batch completes (e.g. refresh background data).
    },

    // ==========================================
    // L1 Bitcoin Deposit Methods
    // ==========================================

    // One-line explainer for the NFC-ready badge.
    onNfcBadge() {
      this.$q.notify({
        message: this.$t('NFC ready'),
        caption: this.$t('Hold a Bitcoin Card or NFC tag to your phone to pay or redeem'),
        timeout: 3500,
        position: 'top',
      });
    },

    openReceiveModalBitcoin() {
      this.showReceiveModal = true;
      // The ReceiveModal will receive this via a prop or event
      this.$nextTick(() => {
        // Emit event to set bitcoin mode
        this.$refs.receiveModal?.setReceiveMode?.('bitcoin');
      });
    },

    /**
     * Check for pending Bitcoin deposits (for banner display)
     */
    async checkPendingBitcoinDeposits() {
      if (!this.isSparkWallet) return;

      const walletId = this.walletStore.activeWalletId;
      const read = ++this.bitcoinDepositRead;
      const isCurrent = () => read === this.bitcoinDepositRead && walletId === this.walletStore.activeWalletId;
      try {
        const provider = await this.walletStore.ensureSparkConnected();
        if (!isCurrent() || !provider?.getPendingDeposits) return;

        const newDeposits = await provider.getPendingDeposits();
        if (!isCurrent()) return;
        this.walletStore.reconcileDepositClaims(newDeposits);

        // An instantly-claimed deposit keeps showing in the SDK's pending
        // list until its confirmations catch up. Filter it everywhere so
        // no banner, chip, or handler ever acts on a UTXO we already swept.
        const unclaimed = newDeposits.filter(
          (d) => !this.walletStore.isDepositClaimed(d.txId, d.outputIndex)
        );

        this.pendingBitcoinDeposits = unclaimed;
        void this.bitcoinDepositsStore.processDeposits(unclaimed, walletId);
      } catch (error) {
        // Silently ignore - wallet may be locked
      }
    },

    /**
     * Start polling for pending Bitcoin deposits
     */
    startBitcoinDepositPolling() {
      this.stopBitcoinDepositPolling();

      // Initial check
      this.checkPendingBitcoinDeposits();

      // Cadence is tuned in stores/bitcoinPreferences.js so it stays a
      // single knob rather than scattered magic numbers.
      this.bitcoinDepositPollingInterval = setInterval(() => {
        this.checkPendingBitcoinDeposits();
      }, BITCOIN_DEPOSIT_POLL_MS);
    },

    /**
     * Stop Bitcoin deposit polling
     */
    stopBitcoinDepositPolling() {
      this.bitcoinDepositRead++;
      if (this.bitcoinDepositPollingInterval) {
        clearInterval(this.bitcoinDepositPollingInterval);
        this.bitcoinDepositPollingInterval = null;
      }
    },

    /**
     * Handle deposits updated from ReceiveModal
     */
    handleBitcoinDepositsUpdated(deposits) {
      this.pendingBitcoinDeposits = deposits.filter(d => !this.walletStore.isDepositClaimed(d.txId, d.outputIndex));
    },

    /**
     * Handle successful Bitcoin withdrawal
     */
    /**
     * Handle a freshly-submitted Bitcoin withdrawal.
     *
     * The L1 sheet emits this once with the SSP-issued request ID and
     * closes itself. From here we:
     *   1. tear down the pending-payment context so the sheet can unmount,
     *   2. refresh the wallet balance (the SSP debits immediately even
     *      though the L1 broadcast happens later),
     *   3. show a persistent "submitted" toast and poll
     *      `getCoopExitRequest` in the background until the SSP returns
     *      the on-chain txid (or reports failure / expiry),
     *   4. swap the toast for either a tappable mempool link or a clear
     *      failure message.
     *
     * Polling lives here (not on the sheet) because the sheet's `v-if`
     * is bound to `pendingPayment`, which we clear in step 1 — moving
     * the polling onto the sheet would race the unmount.
     */
    /**
     * Spark on-chain executor, run from the shared confirm sheet. The
     * amount comes from the sheet, the speed/quote from the fee panel
     * (l1Fee — the commit gate guarantees it's settled before the slide
     * can complete; the guard here is the belt-and-braces backstop).
     *
     * On submit-accepted this deliberately does NOT show the instant-
     * payment success screen: an on-chain withdrawal is a request the
     * SSP still has to broadcast, so the honest surface is the
     * submitted-toast + background monitor (mempool link when it lands).
     */
    async executeSparkL1Withdrawal(amountSats) {
      const fee = this.l1Fee;
      if (!fee?.ready || fee.insufficient) {
        this.$refs.sendSheetRef?.resetSlide();
        return;
      }

      // Bound to the wallet that pays before anything is awaited, so a later
      // wallet switch cannot move a withdrawal that is already under way.
      const walletId = this.getSendingWallet()?.id || null;
      // So are the payment and where it goes.
      const payment = this.pendingPayment;
      const destinationAddress = this.l1DestinationAddress;

      this.isSendingPayment = true;
      try {
        const provider = await beforePaymentLeaves(this.walletStore.ensureSparkConnected(walletId));
        if (!provider?.withdrawToL1) throw new Error('Withdrawal not supported');

        // Written down before the wallet is asked: a retry of this payment
        // never pays twice (services/trackedSend).
        const openSend = describeSend({
          payment: { bitcoinAddress: destinationAddress, bip21: payment?.bip21 }, walletId: walletId || this.walletStore.activeWalletId, walletType: 'spark', amountSats,
          context: this.paymentIntent?.context || 'send',
        });
        if (openSend) openSend.fee = { sats: fee.totalFeeSats };
        const result = await this.walletStore.trackedSend(openSend, (hand) => provider.withdrawToL1({
          amountSats,
          destinationAddress,
          speed: fee.speed,
          feeQuoteId: fee.feeQuoteId,
          feeAmountSats: fee.totalFeeSats,
          deductFeeFromWithdrawalAmount: false,
          // This payment's own key, the same on every try of it.
          idempotencyKey: hand.key,
        }));

        // A verified business stays with the withdrawal, as on every other send.
        const merchantVerification = this.brantaReceipt(payment);
        if (merchantVerification) {
          this.transactionMetadataStore.enqueuePendingContactLink({
            amountSats,
            merchantVerification,
            transactionId: result.requestId || null,
            merchantProof: [result.requestId, result.id, result.txid],
            walletId,
          }).catch((err) => console.warn('[wallet] could not queue the verified business:', err));
        }
        // So does what Pay again may pay: the withdrawal's id is the one its payment is listed under.
        const payAgain = this.payAgainRecordFor({ result: { id: result.requestId }, amount: amountSats, payLink: null, walletType: 'spark', isNostrSend: false, payment });
        if (payAgain) this.queueOnChainPayAgain(payAgain, result.requestId, walletId);
        // The saved contact it pays, found now: Quick pay moves once it completes.
        const paidContactId = payAgain ? this.addressBookStore.findContactByAddress(destinationAddress)?.id || null : null;

        // Same post-submit lifecycle as before the fold: close the sheet,
        // clear the payment, poll in the background with toasts. Polling
        // lives here (not on the sheet) because clearing pendingPayment
        // tears the sheet down.
        this.showSendSheet = false;
        this.cancelBrantaLookup();
        this.pendingPayment = null;
        this.sendingWalletId = null;
        this.l1Fee = null;
        this.sendSheetAmountSats = 0;
        this.refreshPayerBalance(walletId);
        this._monitorL1Withdrawal(result.requestId, walletId, paidContactId);
      } catch (error) {
        if (error?.code === 'PAYMENT_REVIEW_CLOSED') {
          if (this.pendingPayment === payment) this.clearSendSheet();
          return;
        }
        console.error('Withdrawal failed:', error);
        // Sent off, and nobody has said how it ended. A second payment to a
        // Bitcoin address cannot be taken back: the slide is never offered
        // again, the sheet closes and one dialog says to check History.
        if (outcomeOfError(error) === PAYMENT_OUTCOME.UNKNOWN) {
          this.finishUnconfirmedPayment(payment, error, { amount: amountSats, comment: null, sendingWalletId: walletId, walletType: 'spark' });
          return;
        }
        haptics.error();
        const msg = describeL1WithdrawError(error, this.$t.bind(this));
        this.walletStore.showPaymentError(error, {
          context: 'withdraw',
          route: 'L1 withdrawal',
          amountSats,
          title: msg.title,
          reason: msg.description,
          t: this.$t.bind(this),
        });
        this.$refs.sendSheetRef?.resetSlide();
      } finally {
        this.isSendingPayment = false;
      }
    },

    /**
     * Background poll for an L1 withdrawal until it reaches a terminal
     * state. Notification handles update in place: persistent "submitted"
     * → success-with-mempool-link or a clear failure message.
     */
    async _monitorL1Withdrawal(requestId, walletId = null, paidContactId = null) {
      // The wallet that submitted the withdrawal watches it; the active wallet
      // only when no other was named.
      const provider = walletId
        ? this.walletStore.getProvider(walletId)
        : this.walletStore.getActiveProvider();
      if (!provider?.waitForWithdrawalCompletion) {
        console.warn('Paying provider cannot monitor L1 withdrawals');
        return;
      }

      const dismissProcessing = this.$q.notify({
        type: 'ongoing',
        message: this.$t('Bitcoin withdrawal submitted'),
        caption: this.$t('Waiting for the Bitcoin network…'),
        timeout: 0,
        spinner: true
      });

      try {
        const final = await provider.waitForWithdrawalCompletion(requestId);
        dismissProcessing();

        if (final.isFailed) {
          this.$q.notify({
            type: 'negative',
            message: this.$t('Withdrawal failed'),
            caption: this.$t('Your funds remain in your wallet.'),
            timeout: 6000
          });
          this.refreshPayerBalance(walletId);
          return;
        }

        this.recordContactPayment(paidContactId);

        const mempoolUrl = provider.getMempoolExplorerUrl?.();
        const txId = final.txId;

        this.$q.notify({
          type: 'positive',
          message: this.$t('Bitcoin sent'),
          caption: txId ? this.$t('Tap to view transaction') : this.$t('Your withdrawal completed'),
          timeout: 6000,
          actions: (txId && mempoolUrl) ? [{
            icon: 'open_in_new',
            color: 'white',
            handler: () => window.open(`${mempoolUrl}/tx/${txId}`, '_blank')
          }] : []
        });

        this.refreshPayerBalance(walletId);
      } catch (error) {
        console.warn('L1 withdrawal monitor stopped:', error.message);
        dismissProcessing();
        this.$q.notify({
          type: 'warning',
          message: this.$t('Still settling'),
          caption: this.$t('Your withdrawal is taking longer than usual. Check your activity feed.'),
          timeout: 6000
        });
      }
    },

    async switchToWallet(walletId) {
      if (walletId === this.storeActiveWalletId) {
        this.showWalletSwitcher = false;
        return;
      }

      try {
        // Use the wallet store to switch - this keeps Settings in sync. The
        // active wallet changes at once; the sheet closes onto its saved
        // balance while a wallet that is not live yet connects.
        const switching = this.walletStore.switchActiveWallet(walletId);
        this.showWalletSwitcher = false;
        await switching;

        this.$q.notify({
          type: 'positive',
          message: this.$t('Wallet switched'),

        });

        // Check if Spark wallet needs PIN unlock
        await this.checkSparkWalletUnlock();

        // Refresh balance in background (only if provider is available)
        this.updateWalletBalance();
      } catch (error) {
        console.error('Error switching wallet:', error);
        this.walletStore.showPaymentError(error, {
          context: 'connect',
          route: 'Switch wallet',
          t: this.$t.bind(this),
        });
      }
    },

    goToSettings() {
      this.showWalletSwitcher = false;
      this.$router.push('/settings?section=wallets');
    },

    // ==========================================
    // Internal Transfer Methods
    // ==========================================

    /**
     * Open the internal transfer modal
     */
    openTransferModal() {
      this.showWalletSwitcher = false;
      this.showTransferModal = true;
    },

    /**
     * Handle successful internal transfer
     */
    onTransferComplete() {
      // The transfer's completion screen is the confirmation.
      this.updateWalletBalance();
    },

    async initializeWallet() {
      try {
        // Paint the home screen as soon as the saved wallets and balances
        // are loaded. Connecting the wallets, fresh rates and the Spark sync
        // continue behind it and update the figures in place.
        const ready = this.walletStore.initialize();
        await this.walletStore.whenHydrated();
        this.showCachedLastTransaction(this.walletStore.activeWalletId);
        this.showLoadingScreen = false;
        await ready;
        await this.updateWalletBalance();

        // Start L1 Bitcoin deposit polling for banner (after wallet store is ready)
        this.startBitcoinDepositPolling();

        await this.loadFiatRates();
        await this.loadLastTransaction();

        this.startPeriodicRefresh();

        this.showLoadingScreen = false;

        // Check if Spark wallet needs unlocking
        await this.checkSparkWalletUnlock();
      } catch (error) {
        console.error('Error initializing wallet:', error);
        this.showLoadingScreen = false;
      }
    },

    /** Select the wallet's cached preview while its connection comes up. */
    showCachedLastTransaction() {
      this._transactionPreview?.select(this.lastPreviewContext);
    },

    async checkSparkWalletUnlock() {
      // Skip if migration is pending — the migration dialog handles connection
      if (this.walletStore.needsPinMigration) return;

      // Auto-connect Spark wallet if not already connected
      if (this.walletStore.isActiveWalletSpark) {
        const provider = this.walletStore.getActiveProvider();
        if (!provider) {
          try {
            await this.walletStore.connectAllSparkWallets();
            await this.updateWalletBalance();
            this.checkPendingBitcoinDeposits();
          } catch (error) {
            console.warn('Spark auto-connect failed:', error.message);
          }
        }
      }
    },

    async handleMigration() {
      if (!this.migrationPin || this.migrationPin.length < 6) return;

      this.isMigrating = true;
      this.migrationError = '';

      try {
        await this.walletStore.migrateSparkWallets(this.migrationPin);
        this.showMigrationDialog = false;
        this.migrationPin = '';

        await this.updateWalletBalance();
        this.checkPendingBitcoinDeposits();

        this.$q.notify({
          type: 'positive',
          message: this.$t('Wallet unlocked - upgrade complete'),
        });
      } catch (error) {
        console.error('Migration failed:', error);
        this.migrationError = this.$t('Incorrect PIN. Please try again.');
        this.migrationPin = '';
      } finally {
        this.isMigrating = false;
      }
    },

    /** Refresh through the store; every screen reads the accepted result. */
    async updateWalletBalance(opts = {}) {
      const walletId = this.walletStore.activeWalletId;
      if (!walletId) return;
      // A refresh the user is waiting on also re-reads the last transaction
      // right away: it is a local read for Spark and must not wait for the
      // sync, history catch-up and deposit discovery behind the balance.
      if (!opts.preferCached) this.loadLastTransaction();
      try {
        if (this.walletStore.isActiveWalletSpark) {
          // The existing Spark lifecycle owns its periodic reads and events.
          if (!opts.preferCached) await this.walletStore.reconcileSpark([walletId], 'user');
        } else {
          await this.walletStore.refreshBalance(walletId);
        }
      } finally {
        this.loadLastTransaction();
      }
    },

    /** One controller owns every history read and receipt interim state. */
    initializeTransactionPreview() {
      this._transactionPreview = createLatestTransactionPreview({
        readHistory: readLatestTransactionHistory,
        readCache: readCachedTransactions,
        writeCache: mergeCachedTransactions,
        normalizeRow: (raw, context) => normalizeTx(raw, {
          walletType: context.walletType,
          fiatAtSettlement: this.transactionMetadataStore.getFiatAtSettlementForTransaction(raw?.id, context.walletId),
        }),
        prepareTransactions: async (rawRows, context, isCurrent) => {
          if (!isCurrent()) return;
          const txs = rawRows.map(raw => normalizeTx(raw, { walletType: context.walletType }));
          try {
            await this.transactionMetadataStore.consumePendingContactLinks(txs, context.walletId);
          } catch (error) { console.warn('[wallet] pending-contact-link drain failed:', error); }
          if (!isCurrent()) return;
          try {
            await this.transactionMetadataStore.stampFreshTransactions(txs, context.walletId, this.walletStore.preferredFiatCurrency || 'USD');
          } catch (error) { console.warn('[wallet] fiat-at-settlement stamp failed:', error); }
        },
        onChange: state => {
          this.latestTransactionState = state;
          this.lastTransaction = state.transaction;
        },
      });
      this.$watch(() => this.lastPreviewContext, context => {
        this._transactionPreview.select(context);
        const activity = this.walletStore.latestConfirmedReceive?.(context?.walletId);
        if (activity) this._transactionPreview.receive(activity, { replayArrival: false });
        this._transactionPreview.refresh();
      }, { immediate: true, flush: 'sync' });
      // Synchronous: one catch-up may deliver multiple receipts in a turn.
      this.$watch(() => this.walletStore.confirmedReceiveActivity, activity => {
        if (activity) this._transactionPreview.receive(activity);
      }, { flush: 'sync' });
    },

    loadLastTransaction() {
      if (!this._transactionPreview) return Promise.resolve();
      this._transactionPreview.select(this.lastPreviewContext);
      return this._transactionPreview.refresh();
    },

    retryLastTransaction() {
      return this._transactionPreview?.retry();
    },

    openTransactionHistory() {
      this.$router.push('/transactions');
    },

    openReceive() {
      this.showReceiveModal = true;
    },

    openSend() {
      this.showSendModal = true;
    },

    /**
     * Open an action's screen as soon as the app lock is passed, like a tap
     * on Home: never after the wallets connect (a cold start's Spark connect
     * takes seconds). The sheets show their own loading, and Pay waits for
     * the wallets in the payment pipeline, as a tap in Payees does.
     *
     * The intake already waited for the lock; it is awaited again last, so
     * it cannot come back between the check and the screen. An action that a
     * newer one replaced, or that waited too long, is dropped instead of
     * opening a screen out of the blue (isOpenActionCurrent).
     *
     * @param {{ kind: string, contactId: string|null, receivedAt: number, seq: number }} action
     */
    async openWhenUnlocked(action) {
      // On a cold start the contacts may still be loading.
      if (action.kind === 'pay') await this.addressBookStore.initialize();
      await whenAppUnlocked();
      if (!isOpenActionCurrent(action)) return;
      this.runOpenAction(action);
    },

    /**
     * Open the screen a Quick Settings tile or a launcher shortcut asked for
     * (issue #444). Send, Scan and Receive open the same sheets as the Home
     * buttons; Pay opens the saved contact's payment like a tap in Payees.
     * Nothing is filled in and nothing is paid.
     *
     * A payment that is underway, or a sheet the person has to finish, keeps
     * the screen: the action is dropped rather than stacked on top of it. The
     * sheets it may replace are closed first, so two never stack.
     *
     * @param {{ kind: string, contactId: string|null }} action
     */
    runOpenAction(action) {
      if (this.$.isUnmounted) return;
      // Kiosk mode or the last wallet removed while the action waited.
      if (this.walletStore.kioskEnabled || !this.walletStore.activeWallet) return;
      if (this.openActionWouldInterrupt) return;

      if (action.kind === 'pay') {
        const contact = findShortcutContact(this.addressBookStore.entries, action.contactId);
        // A cached iOS menu item may outlive App lock or a contact edit.
        const ios = Capacitor.getPlatform() === 'ios';
        if (ios && this.walletStore.biometricsEnabled) return;
        if (!contact || (ios && !this.addressBookStore.isEntryPayable(contact))) {
          this.$q.notify({ type: 'info', message: this.$t('This contact was removed'), timeout: 3000 });
          return;
        }
        this.closeSheetsForOpenAction();
        usePayContact(this).payContact(contact);
        return;
      }

      this.closeSheetsForOpenAction();
      if (action.kind === 'contacts') {
        this.$router.push('/address-book');
      } else if (action.kind === 'receive') {
        this.openReceive();
      } else if (action.kind === 'send' || action.kind === 'scan') {
        this.openSend();
        // The scanner is the Send sheet's own child surface: closing it
        // leaves the person on Send, where they can paste or type instead.
        if (action.kind === 'scan') this.$nextTick(() => this.$refs.sendModal?.openScanner());
      }
    },

    /** Sheets an open action replaces: nothing in them is lost that the person cannot reopen. */
    closeSheetsForOpenAction() {
      this.showRedeemScanner = false;
      this.showWalletSwitcher = false;
      this.showMenu = false;
      this.showShareApp = false;
    },

    /**
     * Build a best-effort relative time string without pulling in a
     * date library. Falls back to a short absolute date for anything
     * older than a week.
     */
    formatRelativeTime(timestamp) {
      if (!timestamp) return '';
      let ts = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
      if (!Number.isFinite(ts)) return '';
      // Providers speak unix SECONDS; Date math needs ms. Normalize by
      // magnitude (seconds ≈ 1.7e9, ms ≈ 1.7e12; 1e11 separates them for
      // decades) so a seconds timestamp doesn't render as January 1970.
      if (ts > 0 && ts < 1e11) ts *= 1000;
      const diffMs = Date.now() - ts;
      if (diffMs < 0) return this.$t('just now');
      const minute = 60 * 1000;
      const week = 7 * 24 * 60 * minute;
      if (diffMs < minute) return this.$t('just now');
      // "5 minutes ago", "yesterday": the words every other screen uses, in the person's language.
      if (diffMs < week) return whenText(ts, { locale: this.$i18n.locale });
      // Older than a week: show a short absolute date, localised.
      try {
        return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      } catch {
        return '';
      }
    },

    startPeriodicRefresh() {
      this.refreshInterval = setInterval(async () => {
        // updateWalletBalance refreshes the last-tx card in its finally
        // block, so we don't call loadLastTransaction separately here.
        // The tick prefers the SDK's event-stream-backed balance cache;
        // authoritative fetches stay on the post-send/receive paths.
        await this.updateWalletBalance({ preferCached: true });
        await this.loadFiatRates();
        // Keep the profile pill honest while the app remains open: a payment
        // to the user's public name can arrive without touching a wallet.
        await this.socialBucketStore.sync({ identityStore: this.identityStore });
      }, 30000);
    },

    async loadFiatRates() {
      await this.walletStore.loadExchangeRates();
      this.fiatRatesLoaded = this.walletStore.exchangeRatesAvailable;
    },

    async toggleCurrency() {
      if (this.isSwitchingCurrency) return;

      this.isSwitchingCurrency = true;

      // BIP-177: Only 2 modes - bitcoin and fiat
      const modes = ['bitcoin', 'fiat'];
      const currentIndex = modes.indexOf(this.currentDisplayMode);
      const nextIndex = (currentIndex + 1) % modes.length;

      this.currentDisplayMode = modes[nextIndex];

      setTimeout(() => {
        this.isSwitchingCurrency = false;
      }, 200);
    },

    /**
     * 3-state tap cycle on the hero balance:
     *
     *   Bitcoin visible  →  Fiat visible  →  Hidden  →  Bitcoin visible …
     *
     * Gives the user a one-handed thumb-roll between the two
     * unit views they actually toggle between AND a privacy peek
     * (which they can also reach via the Hide Balance Quick Toggle
     * in Settings — both paths share the same persisted store
     * field, so they stay in sync).
     *
     * Re-uses `toggleCurrency()` for the bitcoin↔fiat hop so the
     * existing 200ms swap animation + persistence path is shared.
     */
    async cycleBalanceDisplay() {
      if (this.isSwitchingCurrency) return;

      // 3 → 1: leaving hidden mode lands on Bitcoin view so the
      // cycle has a predictable start each time the user re-engages.
      if (this.walletStore.balanceHidden) {
        this.walletStore.setBalanceHidden(false);
        if (this.currentDisplayMode !== 'bitcoin') {
          this.currentDisplayMode = 'bitcoin';
        }
        return;
      }

      // 1 → 2: bitcoin → fiat is the existing currency hop.
      if (this.currentDisplayMode === 'bitcoin') {
        await this.toggleCurrency();
        return;
      }

      // 2 → 3: fiat → hidden. The currency mode stays on `fiat` so
      // the next "unhide" tap can return to bitcoin (state 1) per
      // the spec above; we don't need to clear it.
      this.walletStore.setBalanceHidden(true);
    },

    getFiatCurrencyIcon() {
      const currency = this.walletStore.preferredFiatCurrency || 'USD';
      const iconMap = {
        'USD': 'tabler:currency-dollar',
        'EUR': 'tabler:currency-euro',
        'GBP': 'tabler:currency-pound',
        'JPY': 'tabler:currency-yen',
        'CNY': 'tabler:currency-yen',
        'INR': 'tabler:currency-rupee',
        'CAD': 'tabler:currency-dollar',
        'AUD': 'tabler:currency-dollar',
        'CHF': 'tabler:currency-frank',
        'KRW': 'tabler:currency-won',
        'BRL': 'tabler:currency-real',
        'MXN': 'tabler:currency-dollar',
        'RUB': 'tabler:currency-rubel',
        'TRY': 'tabler:currency-lira',
      };
      return iconMap[currency.toUpperCase()] || 'tabler:currency-dollar';
    },

    async getSecondaryValue(balance) {
      switch (this.currentDisplayMode) {
        case 'bitcoin':
          // When showing bitcoin, secondary shows fiat
          return await this.getFiatValue(balance);
        case 'fiat':
          // When showing fiat, secondary shows bitcoin using utility
          return formatMainBalanceUtil(balance, this.walletStore.useBip177Format);
        default:
          return await this.getFiatValue(balance);
      }
    },

    formatBalance(balance) {
      // Use utility for BIP-177 or Legacy format
      return formatMainBalanceUtil(balance, this.walletStore.useBip177Format);
    },

    // Helper method for inline template formatting
    formatAmountInline(amount) {
      return formatAmount(amount, this.walletStore.useBip177Format);
    },

    async getFiatValue(balance) {
      try {
        const currency = this.walletStore.preferredFiatCurrency || 'USD';
        const fiatAmount = await fiatRatesService.convertSatsToFiat(balance, currency);

        // Handle unavailable rates - return empty string instead of fake value
        if (fiatAmount === null) {
          return '--';
        }

        return formatFiatAmount(fiatAmount, currency);
      } catch (error) {
        console.error('Error getting fiat value:', error);

        // Check if we have valid stored rates (not guessed/fallback)
        if (!this.walletStore.exchangeRatesAvailable) {
          return '--';
        }

        // Use stored rates only if they're valid
        const btcAmount = balance / 100000000;
        const currency = this.walletStore.preferredFiatCurrency || 'USD';
        const rate = this.walletStore.exchangeRates[currency.toLowerCase()];

        if (!rate) {
          return '--';
        }

        return formatFiatAmount(btcAmount * rate, currency);
      }
    },

    // Payment processing methods

    getActiveWallet() {
      return this.activeWallet;
    },

    // ========================================================================
    // "Pay with": the wallet that pays
    //
    // Every payment is bound to ONE wallet id (`sendingWalletId`, the active
    // wallet until the user or a caller chooses another). The helpers below
    // are the only place that turns that id into a wallet, a type, a
    // balance or an NWC string; the send pipeline asks them instead of
    // reading the active wallet. Nothing here ever switches the active wallet.
    // ========================================================================

    /** The configured wallet with this id, or null. */
    getWalletById(walletId) {
      if (!walletId) return null;
      return (this.walletStore.wallets || []).find((w) => w.id === walletId) || null;
    },

    sparkSenderMismatch(walletId) {
      if (!this.pendingPayment?.sparkInvoice) return false;
      const ownAddress = this.walletStore.getSparkAddress(walletId);
      if (!ownAddress) return false;
      try {
        return sparkInvoiceProblem(decodeSparkDestination(this.pendingPayment.sparkInvoice), {
          ownIdentityPublicKey: identityPublicKeyFromSparkAddress(ownAddress),
        }) === 'sender_mismatch';
      } catch { return false; } // The dispatcher and executor reject malformed invoices.
    },

    /**
     * Type of a configured wallet ('spark' | 'nwc' | 'lnbits' | 'arkade').
     * The active wallet answers from the store's own getter, so a payment
     * from it is typed exactly as it was before "Pay with" existed; an
     * unknown id falls back to the active wallet's type.
     */
    walletTypeOf(walletId) {
      const wallet = this.getWalletById(walletId);
      if (!wallet || wallet.id === this.walletStore.activeWalletId) return this.walletStore.activeWalletType;
      return wallet.type || 'nwc';
    },

    /** A wallet's known balance in sats (the canonical balance state); null while unknown. */
    walletBalanceOf(walletId) {
      return walletId ? (this.walletStore.balanceStates?.[walletId]?.value ?? null) : null;
    },

    /** NWC connection string of a configured wallet; '' when it has none. */
    getNwcUrl(walletId) {
      return this.getWalletById(walletId)?.nwcUrl || '';
    },

    /**
     * The wallet that pays the payment on screen: the "Pay with" choice, else
     * the active wallet. A stale id (the wallet was removed while the sheet
     * was open) falls back to the active wallet rather than to nothing.
     */
    getSendingWallet() {
      if (this.paymentOnly && this.sendingWalletId) return this.getWalletById(this.sendingWalletId);
      return this.getWalletById(this.sendingWalletId) || this.walletStore.activeWallet || null;
    },

    getSendingWalletType() {
      const wallet = this.getSendingWallet();
      if (this.paymentOnly && !wallet) return null;
      return wallet ? this.walletTypeOf(wallet.id) : this.walletStore.activeWalletType;
    },

    /**
     * All wallets ranked for a payment to `destinationType` (active first;
     * see utils/payingWallets). The one place that feeds the store's facts
     * into that list, for the sheet, the commit gate and the default pick.
     * @param {string} destinationType payment type or addressType
     * @param {number} [amountSats] 0 while unknown: no balance check then
     * @param {number|null} [knownFeeSats] the provider's own fee estimate, if any
     */
    rankPayingWallets(destinationType, amountSats = 0, knownFeeSats = null) {
      return listPayingWallets({
        wallets: this.walletStore.wallets || [],
        activeWalletId: this.walletStore.activeWalletId,
        balances: this.walletStore.balances || {},
        connectionStates: this.walletStore.connectionStates || {},
        destinationType,
        amountSats,
        feeReserve: knownFeeReserveSats(destinationType, knownFeeSats),
        exitingWalletIds: this.walletStore.exitingWalletIds,
      });
    },

    /**
     * Which wallet pays a payment to `destinationType`.
     *
     * A caller's explicit choice wins when it names a configured wallet; an
     * unknown id is ignored. A chosen wallet that cannot pay stays chosen:
     * the sheet then says why and lets the user pick another, instead of the
     * payment silently going out from a wallet nobody asked for. Without a
     * choice: the default pick (the active wallet when it can pay, else the
     * first wallet that can, else the active wallet so the sheet can explain).
     *
     * A contact payment starts with the default wallet from Settings. Where
     * that wallet cannot reach this kind of destination at all, the default
     * pick pays and the sheet says so in one line (paymentSheetWalletNotice).
     */
    chooseSendingWalletId(destinationType, requestedId = null, amountSats = 0) {
      if (this.paymentOnly) {
        if (requestedId) return requestedId;
        const preferred = this.paymentPreferences.preferredWalletId;
        if (preferred && this.preferredWalletReaches(destinationType)) return preferred;
      }
      if (requestedId && this.getWalletById(requestedId)) return requestedId;
      const entries = this.rankPayingWallets(destinationType, amountSats);
      return pickDefaultPayingWallet(entries)?.id || this.walletStore.activeWalletId || null;
    },

    /**
     * True when the default wallet from Settings is on this phone, can pay
     * this kind of destination and is not held by its emergency exit.
     * Otherwise it steps aside and the default pick pays (paymentSheetWalletNotice says so).
     */
    preferredWalletReaches(destinationType) {
      const preferred = this.paymentPreferences.preferredWalletId;
      return !!preferred && !!this.getWalletById(preferred) && canWalletPay(this.walletTypeOf(preferred), destinationType)
        && !this.walletStore.exitingWalletIds.includes(preferred);
    },

    /**
     * The amount the payment itself fixes (an invoice's, a fixed LNURL's);
     * 0 when the user still has to type one.
     */
    getFixedPaymentSats() {
      const p = this.pendingPayment;
      if (!p) return 0;
      if (p.fixedAmountSats) return p.fixedAmountSats;
      if (p.amount > 0) return p.amount;
      if (p.minSendable && p.minSendable === p.maxSendable) return Math.floor(p.minSendable / 1000);
      return 0;
    },

    /**
     * The amount (sats) a BOLT11 payload carries; 0 for an amountless
     * invoice or any other payload. Never throws: a malformed invoice is the
     * invoice branch's to report, this only lets the default pick see the
     * amount early.
     */
    invoiceAmountOf(paymentData) {
      if (paymentData?.type !== 'lightning_invoice' || !paymentData.data) return 0;
      try {
        return Number(parseLightningInvoice(paymentData.data).amount) || 0;
      } catch {
        return 0;
      }
    },

    /**
     * The amount (sats) a payload asks for: an invoice's own amount, else a
     * fixed amount it already carries, else its BIP 21 `amount`; 0 when it
     * names none. Every payer pick for one payment reads it, so they all
     * pick for the same number.
     */
    requestAmountSats(paymentData) {
      return this.invoiceAmountOf(paymentData)
        || Number(paymentData?.fixedAmountSats)
        || bip21AmountToSats(paymentData?.bip21?.amount)
        || 0;
    },

    /**
     * The user picked another wallet in "Pay with". Only the payment's wallet
     * changes - the active wallet stays exactly as it is. Capability, balance
     * and the fee estimate follow from the new id (computeds + the
     * sendingWalletId watcher).
     */
    onSendingWalletChange(walletId) {
      // The field is frozen mid-send; this covers a stray event all the same.
      if (this.isSendingPayment || !this.pendingPayment) return;
      if (walletId === this.payerWalletId) return;
      const entry = this.payingWalletEntries.find((w) => w.id === walletId);
      // A wallet that cannot pay is listed with its reason but never selectable.
      if (!entry?.usable || (this.paymentOnly && entry.connectionFailed)) return;
      if (this.paymentOnly) this.sendingWalletPicked = true;
      const previousType = this.getSendingWalletType();
      this.sendingWalletId = walletId;
      // The recipient's currency comes or goes with the wallet (see
      // paymentSheetProps): an amount typed in the other unit is not this
      // wallet's, so the sheet starts the amount again.
      if (this.pendingPayment.currency && sendsPayoutAmount(previousType) !== sendsPayoutAmount(this.getSendingWalletType())) {
        this.$nextTick(() => this.$refs.sendSheetRef?.resetForFreshOpen?.());
      }
      // An on-chain fee quote was priced for the previous wallet.
      this.l1Fee = null;
    },

    /**
     * "Use all": write the amount that sends what the paying wallet holds
     * (utils/useAll). The balance is read afresh first; the amount is only
     * written when it still belongs to this payment and this wallet. Where
     * no amount can be given, one short message says why, off the sheet.
     */
    async onUseAll() {
      const how = this.useAllPlanNow;
      if (!how || this.useAllBusy || this.sendInFlight()) return;
      const payment = this.pendingPayment;
      const walletId = this.payerWalletId;
      const current = () => this.pendingPayment === payment && this.payerWalletId === walletId && !this.sendInFlight();
      const say = (message) => this.$q.notify({ message, timeout: 3500, position: 'top' });
      const nothing = () => say(this.$t('There is nothing in {wallet} to send.', { wallet: this.getSendingWallet()?.name || this.$t('Wallet') }));
      if (how === USE_ALL.OFF) return nothing();
      this.useAllBusy = true;
      try {
        await this.walletStore.refreshBalance(walletId);
        const balance = this.sendingWalletBalance;
        if (!current()) return;
        if (!Number.isSafeInteger(balance) || balance <= 0) return nothing();
        const found = await this.useAllAmount(how, balance, payment, walletId);
        if (!current()) return;
        if (!found) say(this.$t('The amount for your whole balance could not be confirmed. Try again, or enter an amount.'));
        else if (!(found.amountSats > 0)) say(this.$t('Your balance does not cover the fee.'));
        else {
          const amount = this.paymentSheetProps?.amount;
          this.$refs.sendSheetRef?.setAmountSats(capToRecipient(found.amountSats, amount?.mode === 'range' ? amount.maxSats || 0 : 0));
        }
      } catch (error) {
        console.warn('[wallet] Use all found no amount:', error?.name || 'Error');
        if (current()) say(this.$t('The amount for your whole balance could not be confirmed. Try again, or enter an amount.'));
      } finally {
        this.useAllBusy = false;
      }
    },

    /** The amount for what the paying wallet holds, by what that wallet can stand by: `{ amountSats }`, or null for none. */
    async useAllAmount(how, balance, payment, walletId) {
      if (how === USE_ALL.ALL) return { amountSats: balance };
      if (how === USE_ALL.KEEP) return { amountSats: useAllKeepingAllowance(balance) };
      if (how === USE_ALL.RESERVE) {
        // The server states its reserve for an invoice, so one is asked for:
        // without a note or any detail about the payer, and never paid.
        const provider = await this.walletStore.ensureLNBitsConnected(walletId);
        const invoiceFor = async (sats) => (payment.lightningAddress
          ? await this.fetchLightningAddressInvoice(payment.lightningAddress, sats, null)
          : await this.fetchLNURLInvoice(payment.lnurl, sats)).pr;
        return useAllByQuote(balance, async (sats) => {
          const reserve = await provider.getFeeReserveSats(await invoiceFor(sats));
          return reserve == null ? null : { feeSats: reserve };
        });
      }
      if (this.getSendingWalletType() === 'arkade') {
        const provider = await this.walletStore.ensureArkadeConnected(walletId);
        const found = await useAllByQuote(balance, async (sats) => {
          const quote = await provider.getBitcoinSendFeeEstimate({ bitcoinAddress: payment.bitcoinAddress, amount: sats });
          return { feeSats: quote.fee };
        });
        // Less than the address can be sent is nothing to send: the fee takes it.
        return found && found.amountSats < bitcoinDustLimit(payment.bitcoinAddress) ? { amountSats: 0 } : found;
      }
      // A Spark wallet and an invoice that names no amount.
      const provider = await this.walletStore.ensureSparkConnected(walletId);
      return useAllByQuote(balance, async (sats) => {
        const quote = await provider.getLightningSendFeeEstimate(payment.invoice, sats);
        return { feeSats: quote.estimatedFeeSats, isEstimate: !!quote.isEstimated };
      });
    },


    openSendingWalletExit() {
      const walletId = this.sendingWalletBlock?.id;
      if (!walletId) return;
      this.onSendSheetCancel();
      this.$router.push(`/security/exit/${walletId}`);
    },

    /**
     * "Try again" on a paying wallet whose connection failed: connect that
     * wallet again. Whether it can pay now follows from the store's
     * connection state (sendingWalletBlock), so a failure simply leaves the
     * same line and the same control on the sheet.
     */
    async retrySendingWallet() {
      const walletId = this.payerWalletId;
      if (!walletId || !this.sendingWalletRetryable || this.walletReconnecting || this.sendInFlight()) return;
      this.walletReconnecting = true;
      try {
        await this.walletStore.ensureWalletConnectedForTransfer(walletId);
      } catch (error) {
        console.warn('The paying wallet could not be connected:', error?.message || error);
      } finally {
        this.walletReconnecting = false;
      }
    },

    /**
     * Refresh the balance of the wallet that just paid. The active wallet gets
     * the full home refresh (balance + last-transaction card) as ever. Any other
     * wallet only has its own balance re-read - the home screen shows a
     * different wallet - and, the money having left already, a failure here is
     * only worth a warning.
     */
    async refreshPayerBalance(walletId) {
      if (!walletId || walletId === this.activeWallet?.id) {
        await this.updateWalletBalance();
        return;
      }
      try {
        if (this.walletTypeOf(walletId) === 'spark') await this.walletStore.reconcileSpark([walletId], 'user');
        else await this.walletStore.refreshBalance(walletId);
      } catch (error) {
        console.warn('Could not refresh the balance of the wallet that paid:', error?.message || error);
      }
    },

    /** Receive's Request: ask a contact for the amount Receive already had. */
    handleRequestMoney() {
      this.requestMoneySats = this.$refs.receiveModal?.intendedReceiveSats || 0;
      this.showReceiveModal = false;
      this.$nextTick(() => {
        this.showRequestMoney = true;
      });
    },

    handleScanWithdraw() {
      // Carry whatever amount the user already set — a created invoice or the
      // value typed on the keypad — into the redeem scan, mirroring the
      // NFC-tap path. The modal closes here, so stash it for onPaymentDetected
      // to read after the withdraw QR is scanned.
      this.pendingWithdrawTargetSats = this.$refs.receiveModal?.intendedReceiveSats || null;
      this.showReceiveModal = false;
      this.$nextTick(() => {
        this.showRedeemScanner = true;
      });
    },

    /**
     * Redeem scan → canonical dispatcher. The scanner is redeem-flavored
     * chrome only; classification is the same parsePaymentDestination the
     * deep-link path uses, so every form a withdraw QR takes (bare lnurl1,
     * lightning:/lnurlw: wrappers, ATM fallback URLs) resolves identically.
     * A non-withdraw code still routes correctly — someone who scans an
     * invoice here gets the pay flow, not a dead end.
     */
    onRedeemScanned(value) {
      const parsed = parsePaymentDestination(value);
      if (!parsed || parsed.type === 'unknown' || (!parsed.valid && !parsed.unsupported)) {
        // Nothing will consume the stashed receive amount — drop it so it
        // can never leak into a later, unrelated withdraw.
        this.pendingWithdrawTargetSats = null;
        this.$q.notify({
          type: 'negative',
          message: this.$t("We don't recognize this code"),
          caption: this.$t("It doesn't look like a payment request"),
          timeout: 4000,
        });
        return;
      }
      const data = parsed.data || parsed.invoice || parsed.offer || parsed.address || parsed.lnurl || value;
      // Carry the BIP21 metadata so a scanned unified QR can take the
      // native-rail shortcut in onPaymentDetected, same as the Send field.
      void this.onPaymentDetected({
        data,
        type: parsed.type,
        rawInput: value,
        ...(parsed.bip21 ? { bip21: parsed.bip21 } : {}),
      });
    },

    // ========================================================================
    // LNURL-Withdraw Methods
    // ========================================================================

    async executeWithdraw() {
      if (!this.pendingPayment || this.pendingPayment.type !== 'lnurl_withdraw') return;
      if (!this.canConfirmWithdraw) return;

      const amountSats = this.withdrawAmountSats;
      if (!amountSats || amountSats <= 0) {
        this.$q.notify({
          type: 'negative',
          message: this.$t('Invalid amount'),
          icon: 'las la-exclamation-triangle',
          timeout: 10000,
        });
        return;
      }
      const description = this.pendingPayment.defaultDescription || 'Withdrawal';

      try {
        // Step 1: Create invoice
        this.lnurlWithdrawStatus = 'creating';
        const invoice = await this.createInvoiceForWithdraw(amountSats, description);
        this.lnurlWithdrawInvoice = invoice;

        this.lnurlWithdrawStatus = 'submitting';
        await this.$refs.withdrawAuthorization.submit(
          this.pendingPayment, invoice.payment_request, amountSats,
        );

        // Step 3: Monitor for incoming payment — the existing
        // PaymentConfirmation surface (SuccessCheckmark + amount)
        // fires once the monitor confirms receipt.
        this.lnurlWithdrawStatus = 'monitoring';
        await this.startWithdrawPaymentMonitor(invoice, amountSats);

      } catch (error) {
        // Sanitize the error before anything reads `.message` — the PIN
        // could be in there via a platform-level network error stringifying
        // the callback URL, and we don't want it landing in console output
        // or the cross-app payment-error notification surface.
        if (error?.name === 'AbortError') { this.resetWithdrawState(); return; }
        // A card locked after three wrong PINs is an answer, not a fault:
        // shown in the sheet with who can fix it, no error dialog.
        if (error?.code === 'CARD_BLOCKED') {
          this.resetWithdrawState();
          this.withdrawCardLocked = true;
          haptics.error();
          return;
        }
        const safeMessage = safeWithdrawError(error?.message);
        const safeError = new Error(safeMessage);
        safeError.name = error?.name || 'Error';
        // Carry the code: translateErrorCode keys on it (ARKADE_LN_UNAVAILABLE
        // and friends), and codes never contain PINs.
        if (error?.code) safeError.code = error.code;
        keepOrigin(error, safeError);

        console.error('Withdraw failed:', safeMessage);
        this.lnurlWithdrawStatus = 'error';
        this.lnurlWithdrawError = safeMessage;
        this.walletStore.showPaymentError(safeError, {
          context: 'withdraw',
          walletType: this.walletStore.activeWalletType,
          route: 'LNURL-withdraw',
          amountSats: typeof amountSats === 'number' ? amountSats : undefined,
          t: this.$t.bind(this),
        });
        // Reset to idle after showing error briefly
        setTimeout(() => {
          if (this.lnurlWithdrawStatus === 'error') {
            this.lnurlWithdrawStatus = 'idle';
            this.lnurlWithdrawError = null;
          }
        }, 4000);
      }
    },

    // ========================================================================
    // LUD-14 vouchers — reusable withdraw links
    // ========================================================================

    /** Refresh only after receipt is confirmed; callback acceptance is not settlement. */
    async refreshVoucherAfterWithdraw(voucherId, receiptVersion) {
      const result = await this.withdrawVouchersStore.refresh(voucherId);
      if (this.withdrawReceiptVersion !== receiptVersion || !this.showWithdrawSuccess) return;
      if (result.ok && result.voucher) {
        this.withdrawSuccessNote = this.voucherSuccessNote(result.voucher);
      } else if (result.erased) {
        this.withdrawSuccessNote = '';
      }
    },

    /**
     * Sweep a saved voucher: hand its balanceCheck URL to the canonical
     * dispatcher, which fetches the fresh withdrawRequest (new k1, current
     * bounds), tracks whatever URL it rotated to, and opens the redeem sheet.
     * One path — a voucher redeems exactly like a scanned QR. `targetSats`
     * pre-fills the redeem sheet; Home's "Waiting for you" passes none.
     */
    redeemVoucher(voucher, targetSats = null) {
      if (!voucher?.balanceCheck) return;
      this.pendingWithdrawTargetSats = targetSats;
      this.showReceiveModal = false;
      void this.onPaymentDetected({ type: 'lnurl', data: voucher.balanceCheck });
    },

    /** Redeem from Receive's voucher list: carry the amount Receive already had. */
    redeemVoucherFromReceive(voucher) {
      this.redeemVoucher(voucher, this.$refs.receiveModal?.intendedReceiveSats || null);
    },

    /**
     * Keep a storeable service's LUD-06 logo, downscaled, in the local image
     * registry under the address it is stamped with. Fire-and-forget: the
     * tx row and the address book read the registry live, so nothing waits
     * on this, and a logo that fails to decode simply leaves the glyph.
     */
    rememberServiceImage(address, serviceMeta) {
      if (!address || !serviceMeta?.image) return;
      normalizeServiceImage(serviceMeta.image)
        .then((dataUrl) => { if (dataUrl) this.serviceImagesStore.put(address, dataUrl); })
        .catch(() => {});
    },

    /** The Receive sheet owns navigation; opening its list refreshes stale data. */
    openVouchers() {
      this.withdrawVouchersStore.refreshStale().catch(() => {});
    },

    /**
     * Drop our copy of a voucher, after asking. The URL is the bearer right
     * to whatever is left, and a rotating service may no longer honour the
     * paper code, so this is destructive enough to confirm.
     */
    removeVoucher(voucher) {
      if (!voucher?.id) return;
      this.$q.dialog({
        title: this.$t('Remove voucher?'),
        cardClass: 'voucher-remove-dialog',
        focus: 'cancel',
        message: this.$t('Removing this voucher may permanently lose access to its remaining funds.'),
        cancel: { label: this.$t('Cancel'), flat: true, noCaps: true, color: undefined, class: 'voucher-cancel-action' },
        ok: { label: this.$t('Remove'), flat: true, noCaps: true, color: undefined, class: 'voucher-danger-action' },
        persistent: true,
      }).onOk(() => {
        this.withdrawVouchersStore.forget(voucher.id).catch(() => {});
      });
    },

    async createInvoiceForWithdraw(amountSats, description) {
      const walletId = this.walletStore.activeWalletId;
      if (this.walletStore.activeWalletType === 'arkade') {
        // Arkade's Lightning rail is out of service (Boltz retired); an
        // LNURL-withdraw needs an invoice this wallet cannot mint. Throw the
        // coded error so the dialog shows the translated outage copy.
        const err = new Error('Lightning is temporarily unavailable for Arkade wallets');
        err.code = 'ARKADE_LN_UNAVAILABLE';
        throw err;
      }
      // The store makes the invoice the way every receiving screen does: one
      // connection per wallet, NWC grants checked (a connection that may not
      // receive says so), a stale connection reconnected.
      const result = await this.walletStore.createInvoiceDetailsOnWallet(walletId, amountSats, description);

      // Normalized to snake_case for PaymentMonitor.
      return {
        payment_request: result.paymentRequest,
        payment_hash: result.paymentHash,
        // Spark-specific receive request ID (UUID). Required by
        // getLightningReceiveRequest() — the payment hash is NOT a valid
        // ID for that endpoint. Other backends won't populate this.
        invoice_id: result.id || null,
        walletId,
        amount: amountSats,
        expires_at: result.expiresAt || Math.floor(Date.now() / 1000) + 3600
      };
    },

    async startWithdrawPaymentMonitor(invoice, amountSats) {
      const walletType = this.walletStore.activeWalletType;

      if (walletType === 'spark') {
        // Spark: event-based monitoring as a wake-up signal, verified
        // against the specific invoice. The raw `onPaymentReceived`
        // callback fires for ANY incoming payment (the SDK doesn't
        // expose which invoice was settled), so without this filter an
        // unrelated wallet credit — or even a stale cached event — would
        // close the sheet before the user's withdraw actually settles.
        // We confirm via `lookupInvoice` and fall through silently if
        // the event doesn't correspond to our payment hash.
        try {
          // Pinned to the wallet that minted the invoice: a switch while the
          // withdraw is in flight must not move the watch to another account.
          const provider = await this.walletStore.ensureSparkConnected(invoice.walletId || this.walletStore.activeWalletId);
          // Prefer the Spark receive request ID for getLightningReceiveRequest;
          // fall back to the payment hash, which lookupInvoice resolves via
          // the transfer-list scan.
          const lookupKey = invoice.invoice_id || invoice.payment_hash;
          this.withdrawSparkUnsubscribe = provider.onPaymentReceived(async () => {
            if (this.lnurlWithdrawStatus !== 'monitoring') return;
            if (!lookupKey || typeof provider.lookupInvoice !== 'function') return;
            try {
              const result = await provider.lookupInvoice(lookupKey);
              if (result?.paid) {
                this.handleWithdrawConfirmed(result.amount || amountSats);
              }
            } catch (e) {
              console.warn('lookupInvoice failed during Spark withdraw monitoring:', e);
            }
          });
          // Belt-and-braces: also run polling as a safety net so that if
          // the event never fires (cold session, dropped subscription)
          // the withdraw still settles. The polling monitor filters by
          // payment_hash and stops itself once confirmed.
          this.startWithdrawPollingMonitor(invoice, amountSats);
        } catch (error) {
          console.warn('Spark event monitoring failed, falling back to polling:', error);
          this.startWithdrawPollingMonitor(invoice, amountSats);
        }
      } else if (walletType === 'lnbits' || walletType === 'arkade') {
        // Both expose a provider `lookupInvoice(hash)`; the generic polling
        // monitor confirms the reverse-swap / invoice settling into the wallet.
        this.startWithdrawPollingMonitor(invoice, amountSats);
      } else {
        // NWC
        this.startWithdrawNWCPollingMonitor(invoice, amountSats);
      }
    },

    startWithdrawPollingMonitor(invoice, amountSats) {
      const provider = this.walletStore.getActiveProvider();
      if (!provider) {
        this.lnurlWithdrawStatus = 'error';
        this.lnurlWithdrawError = this.$t('Could not check payment status. Please check again.');
        return;
      }

      this.withdrawPaymentMonitor = createPaymentMonitor();
      this.withdrawPaymentMonitor.start({
        invoice,
        provider: {
          lookupInvoice: async (hash) => {
            const result = await provider.lookupInvoice(hash);
            return result;
          }
        },
        onStatusChange: (status, data) => {
          if (status === PaymentStatus.CONFIRMED) {
            this.handleWithdrawConfirmed(data.amount || amountSats);
          } else if (status === PaymentStatus.EXPIRED || status === PaymentStatus.ERROR) {
            this.lnurlWithdrawStatus = 'error';
            this.lnurlWithdrawError = this.$t(status === PaymentStatus.EXPIRED ? 'Payment expired' : 'Could not check payment status. Please check again.');
          }
        }
      });
    },

    startWithdrawNWCPollingMonitor(invoice, amountSats) {
      const activeWallet = this.getActiveWallet();
      if (!activeWallet?.nwcString) {
        this.lnurlWithdrawStatus = 'error';
        this.lnurlWithdrawError = 'No active wallet found';
        return;
      }

      // The store's one way to see an invoice paid (services/nwcReceive for
      // NWC): it reconnects the wallet when needed and believes only a
      // settled record. A check that fails is "not paid yet", as before.
      const walletId = this.walletStore.activeWalletId;
      const wrappedProvider = {
        lookupInvoice: (hash) => this.walletStore.lookupInvoiceOnWallet(walletId, hash).catch(() => ({ paid: false })),
      };

      this.withdrawPaymentMonitor = createPaymentMonitor();
      this.withdrawPaymentMonitor.start({
        invoice,
        provider: wrappedProvider,
        onStatusChange: (status, data) => {
          if (status === PaymentStatus.CONFIRMED) {
            this.handleWithdrawConfirmed(data.amount || amountSats);
          } else if (status === PaymentStatus.EXPIRED || status === PaymentStatus.ERROR) {
            this.lnurlWithdrawStatus = 'error';
            this.lnurlWithdrawError = this.$t(status === PaymentStatus.EXPIRED ? 'Payment expired' : 'Could not check payment status. Please check again.');
          }
        }
      });
    },

    async handleWithdrawConfirmed(amount) {
      // Idempotency guard — both the Spark event listener and the
      // polling monitor can race to confirm the same payment. The
      // first one wins; subsequent calls are silently ignored so we
      // don't double-fire the success modal or thrash status.
      if (this.lnurlWithdrawStatus === 'confirmed') return;

      this.stopWithdrawMonitor();
      this.lnurlWithdrawStatus = 'confirmed';

      this.withdrawConfirmedAmount = amount;

      const voucher = this.pendingPayment?.voucherId
        ? this.withdrawVouchersStore.byId(this.pendingPayment.voucherId)
        : this.withdrawVouchersStore.byUrl(this.pendingPayment?.balanceCheck);
      const receiptVersion = ++this.withdrawReceiptVersion;
      // Until a fresh service response arrives, do not present an estimate as fact.
      this.withdrawSuccessNote = voucher ? this.$t('Find your voucher under Receive.') : '';

      // Surface the success screen and close the sheet FIRST, so the confirm
      // sheet never lingers behind the (optional) fiat lookup. Fiat is
      // decorative and fills in reactively below.
      this.withdrawConfirmedFiat = '';
      this.showWithdrawSheet = false;
      this.pendingPayment = null;
      this.showWithdrawSuccess = true;
      if (voucher) {
        this.refreshVoucherAfterWithdraw(voucher.id, receiptVersion)
          .catch((error) => console.warn('[vouchers] post-withdraw check failed:', error));
      }

      try {
        const currency = this.walletStore.preferredFiatCurrency || 'USD';
        const fiatAmount = await fiatRatesService.convertSatsToFiat(amount, currency);
        if (fiatAmount !== null) {
          this.withdrawConfirmedFiat = approximately(formatFiatAmount(fiatAmount, currency));
        }
      } catch (e) {
        // Fiat conversion optional
      }

      await this.updateWalletBalance();
    },

    stopWithdrawMonitor() {
      if (this.withdrawPaymentMonitor) {
        this.withdrawPaymentMonitor.stop();
        this.withdrawPaymentMonitor = null;
      }
      if (this.withdrawSparkUnsubscribe) {
        this.withdrawSparkUnsubscribe();
        this.withdrawSparkUnsubscribe = null;
      }
    },

    resetWithdrawState() {
      this.stopWithdrawMonitor();
      this.lnurlWithdrawStatus = 'idle';
      this.lnurlWithdrawError = null;
      this.lnurlWithdrawInvoice = null;
      this.withdrawConfirmedAmount = 0;
      this.withdrawConfirmedFiat = '';
      this.withdrawSuccessNote = '';
    },

    /**
     * The success screen's one line about a voucher, or '' for an ordinary
     * withdraw code, based only on a fresh service response.
     */
    voucherSuccessNote(voucher) {
      if (!voucher) return '';
      const left = this.withdrawVouchersStore.displaySats(voucher);
      if (left > 0) {
        return this.$t('{amount} left on this voucher. Find it under Receive.', {
          amount: formatAmount(left, this.walletStore.useBip177Format),
        });
      }
      return this.$t(voucher.exhausted ? 'This voucher is now empty.' : 'Find your voucher under Receive.');
    },

    startMerchantCountdown() {
      this.stopMerchantCountdown();
      this.merchantCountdown = 90;
      this.merchantCountdownTimer = setInterval(() => {
        this.merchantCountdown--;
        if (this.merchantCountdown <= 0) {
          // A payment already on its way finishes first; its outcome is
          // said on this sheet, then the code may expire.
          if (this.isSendingPayment) return;
          this.stopMerchantCountdown();
          this.showSendSheet = false;
          this.pendingPayment = null;
          this.sendingWalletId = null;
          this.$q.notify({
            type: 'warning',
            message: this.$t('Payment expired'),
            caption: this.$t('The merchant QR code has expired. Please scan again.'),
            icon: 'schedule',
            timeout: 5000,
          });
        }
      }, 1000);
    },

    stopMerchantCountdown() {
      if (this.merchantCountdownTimer) {
        clearInterval(this.merchantCountdownTimer);
        this.merchantCountdownTimer = null;
      }
      this.merchantCountdown = 0;
    },

    onWithdrawSuccessClosed() {
      this.showWithdrawSuccess = false;
      this.resetWithdrawState();
      this.paymentAmount = '';
    },

    /**
     * Re-route a BIP21-resolved destination onto a native rail the paying
     * wallet can settle for free (Spark transfer) or near-free (ark1 → ark1).
     * `payerType` is that wallet's type (the active wallet's when omitted).
     *
     * A silent payment address (`sp=`) takes the place of the plain address
     * next to it for a wallet that can pay it (silentPaymentInstead).
     *
     * Only destinations that came out of the URI itself are re-routed
     * (lightning_invoice / bitcoin_address / silent_payment / bolt12_offer);
     * a payload that is already on a native rail, or that never was a BIP21
     * URI, passes through untouched. The rail values are pre-validated by
     * nativeRailsFromBip21 — a malformed spark=/ark= param can never hijack
     * the destination.
     *
     * For the send flow, which the kiosk's withdraw opens too. Batch send and
     * internal transfers read no codes, and an Auto-Transfer rule reads one
     * for its own wallet (utils/autoTransfer readDestination).
     */
    preferNativeBip21Rail(paymentData, payerType = this.walletStore.activeWalletType) {
      const bip21 = paymentData?.bip21;
      if (!bip21) return paymentData;
      const reroutable = paymentData.type === 'lightning_invoice'
        || paymentData.type === 'bitcoin_address'
        || paymentData.type === 'silent_payment'
        || paymentData.type === 'bolt12_offer';
      if (!reroutable) return paymentData;

      const rails = nativeRailsFromBip21(bip21);
      const amountSats = bip21AmountToSats(bip21.amount);
      const withAmount = amountSats ? { fixedAmountSats: amountSats } : {};

      if (payerType === 'spark' && rails.spark) {
        return { ...paymentData, type: 'spark_address', data: rails.spark, ...withAmount };
      }
      const silent = silentPaymentInstead(bip21, paymentData.type, payerType);
      if (silent) return { ...paymentData, type: 'silent_payment', data: silent };
      if (payerType === 'arkade' && rails.ark) {
        return { ...paymentData, type: 'arkade_address', data: rails.ark, ...withAmount };
      }
      return paymentData;
    },

    /**
     * A destination was handed over: look it up and put it on the sheet.
     *
     * On Home the sheet has one owner at a time. Each call is a new lookup
     * (`lookup`; a call that re-dispatches itself passes its own on), and
     * only the newest may put its payment on the sheet: an older one that
     * answers late is dropped. None may while a payment is being confirmed
     * or sent, so the payment on screen is always the one that is paid.
     */
    async onPaymentDetected(paymentData, lookup = null) {
      const attempt = this._preparationAttempt;
      if (!this.paymentOnly) lookup ??= this._paymentLookup = (this._paymentLookup || 0) + 1;
      const alive = () => this.paymentOnly
        ? this.isContextualAttemptCurrent(attempt)
        : !this._paymentDisposed && !this.paymentFlow?.active && lookup === this._paymentLookup && !this.sendInFlight();
      if (!alive()) return;

      if (!this.paymentOnly && offerAddressRequest(paymentData.data, { t: this.$t.bind(this), paymentOnly: !!paymentData.paymentOnly || !!paymentData.nostrPubkey })) {
        this.pendingWithdrawTargetSats = null;
        this.showSendModal = false;
        this.showReceiveModal = false;
        this.showRedeemScanner = false;
        return;
      }

      // Drive the Send sheet's loading CTA + inline error only when the request
      // came from the open sheet — or from the home clipboard strip, which
      // resolves with the sheet still down and reveals it (text + reason)
      // only if this fails. Deep-link / external calls (fromField=false) keep
      // the existing dialog-based error path and never touch the sheet.
      const fromField = this.paymentOnly || this.showSendModal || this.clipboardResolving;
      let delegated = false; // a nested re-dispatch (NIP-05 rescue) owns the outcome
      let resolved = true;   // assume we'll reach a confirm sheet / handoff
      let cardRead = null;   // this call's "reading the card" sheet, while it is up
      if (fromField) { this.sendResolving = true; this.sendResolveError = ''; }

      // Consume any amount stashed by the Receive modal's "Redeem" button
      // (which closes the modal before this scan, so it can't be read live
      // below). Cleared unconditionally so a stale value can never leak into
      // an unrelated withdraw.
      const deferredWithdrawTargetSats = this.pendingWithdrawTargetSats;
      this.pendingWithdrawTargetSats = null;

      // "Pay with": a caller (a contact tap, a chat request) may name the
      // wallet that should pay. That is a request about WHO pays, not part of
      // WHAT is paid, so it leaves the payload here - pendingPayment never
      // carries it - and rides along explicitly when this call re-dispatches
      // itself.
      const { sendingWalletId: requestedWalletId = null, ...payload } = paymentData;
      // A typed invoice handoff and a scanned spark1… string share the
      // decoder. Never downgrade an explicitly requested invoice to a transfer.
      const invoiceOnly = payload.type === 'spark_invoice';
      paymentData = payload;
      if (invoiceOnly) {
        paymentData.data ||= payload.sparkInvoice || payload.invoice;
        delete paymentData.invoice;
      }

      // The wallet that pays. Decided on first use - a withdrawal (a receive)
      // never needs one - and decided again when a branch learns the amount,
      // because the default pick passes over a wallet that cannot cover it.
      // The wallet-specific rails below (native BIP21 rail, NWC payload
      // shape, balance checks) follow this wallet, not the active one.
      let payerId = null;
      let payerAmount = null;
      const payerFor = (amountSats = 0) => {
        if (payerId === null || payerAmount !== amountSats) {
          // The same destination type the review judges by, so the wallet
          // picked here is one the review will let pay.
          const destinationType = paymentData.type === 'lightning_invoice' && !(this.invoiceAmountOf(paymentData) > 0)
            ? AMOUNTLESS_INVOICE : paymentData.type;
          payerId = this.chooseSendingWalletId(destinationType, requestedWalletId, amountSats);
          payerAmount = amountSats;
        }
        return payerId;
      };

      try {
        // A contact handoff is exclusively a payment. Do not let a stale or
        // unexpected destination open authentication, receive or address UI.
        if (this.paymentOnly && !['lightning_invoice', 'lnurl', 'lightning_address', 'nostr_identifier', 'spark_address', 'spark_invoice', 'arkade_address', 'bitcoin_address', 'silent_payment'].includes(paymentData.type)) {
          resolved = false;
          this.failSendResolution(this.$t('This link cannot be used for a payment. Ask the recipient for a payment request.'), true, { retryable: false });
          return;
        }

        // A unified receive QR (bitcoin:addr?lightning=...&spark=...&ark=...)
        // may offer a rail this wallet speaks natively at zero / near-zero
        // fee. Take that road before anything else: the resolved Lightning /
        // on-chain destination is swapped for the native address from the
        // same URI, and a BIP21 amount= carries over as the fixed amount so
        // every rail asks the payer for the same number. "This wallet" is
        // the one that will pay.
        paymentData = this.preferNativeBip21Rail(
          paymentData,
          paymentData?.bip21 ? this.walletTypeOf(payerFor(this.requestAmountSats(paymentData))) : undefined,
        );

        // Transform the payment data to match expected structure
        if (paymentData.type === 'unsupported_silent_payment' && paymentData.data) {
          // A later version than any wallet can pay. Stop before any
          // provider call with the explanation, exactly like BOLT12 offers.
          this.walletStore.showUnsupportedSilentPayment({
            route: 'Silent payment address',
            t: this.$t.bind(this),
          });
          return;
        }

        if (paymentData.type === 'bolt12_offer' && paymentData.data) {
          // This is a recognized payment request, but none of our wallet
          // providers can request and pay the BOLT12 invoice behind an offer.
          // Stop before opening confirmation or calling a provider: no payment
          // has been attempted, and the user needs a clear next step.
          this.walletStore.showUnsupportedBolt12Offer({
            route: 'BOLT12 offer',
            t: this.$t.bind(this),
          });
          return;
        }

        if (paymentData.type === 'nostr_identifier' && paymentData.data) {
          // System-camera / deep-link entry for a Nostr identity
          // (nostr:npub… from the identity-card QR, or another client).
          // Resolve the profile to its Lightning target and re-dispatch —
          // the same rails the Send sheet uses for a typed npub, carrying
          // the person's identity onto the confirm sheet.
          const target = await this.resolveNostrTarget(paymentData.data);
          if (!alive()) return;
          if (!target?.address) {
            resolved = false;
            this.failSendResolution(this.$t("We couldn't resolve this Nostr profile"), fromField);
            return;
          }
          delegated = true; // the recursive call owns resolving / close / error
          return this.onPaymentDetected({
            ...paymentData,
            type: target.kind, // 'lightning_address' | 'lnurl'
            data: target.address,
            _nostrResolved: true,
            nostrPubkey: target.pubkey,
            nostrNpub: target.npub,
            nostrProfile: target.profile,
            nostrProfileEvent: target.profileEvent,
            nostrRelayHints: target.relayHints,
            sendingWalletId: requestedWalletId,
          }, lookup);
        }

        if (paymentData.type === 'lightning_invoice' && paymentData.data) {
          // Parse the invoice to get the amount
          const parsedInvoice = parseLightningInvoice(paymentData.data);

          this.pendingPayment = {
            ...paymentData,
            invoice: paymentData.data,
            amount: parsedInvoice.amount,
            description: parsedInvoice.description,
            invoiceExpiresAt: parsedInvoice.expiry * 1000,
          };
        } else if (paymentData.type === 'lnurl' && paymentData.data) {
          // LUD-04 (LNURL-auth) is identity, not payment. It uses the same
          // bech32 carrier (lnurl1...) and the same lightning: deep-link
          // scheme as LNURL-pay/withdraw, so the WalletFactory hands it to
          // us classified as 'lnurl'. Detect it locally first — `tag=login`
          // means we must NOT hit the callback URL with a plain GET (that
          // would burn the k1 challenge before we sign it).
          if (looksLikeLud04(paymentData.data)) {
            if (this.paymentOnly) {
              resolved = false;
              this.failSendResolution(this.$t('This link cannot be used for a payment. Ask the recipient for a payment request.'), true, { retryable: false });
              return;
            }
            if (this.openIdentityAuthFromLnurl(paymentData.data)) return;
          }

          // A card (lnurlw://) gets its sheet on the tap itself: the card on
          // screen while its service answers, instead of nothing at all.
          if (!fromField && isCardLink(paymentData.data)) {
            this.resetWithdrawState();
            cardRead = Symbol('card read');
            this.withdrawReading = { host: withdrawLinkHost(paymentData.data), id: cardRead };
            this.showWithdrawSheet = true;
            haptics.tap();
          }

          // Fetch LNURL endpoint info for all wallet types to determine pay vs withdraw
          const lnurlInfo = await this.fetchLNURLInfo(paymentData.data);
          if (!alive()) return;

          // The reading sheet was closed while the card's service answered:
          // the person changed their mind, so nothing opens again.
          if (cardRead && this.withdrawReading?.id !== cardRead) return;

          if (lnurlInfo.error || !lnurlInfo.lnurlType) {
            // Surface it where the user is: inline in the Send field when that's
            // where it came from, else the global error dialog (PaymentErrorDialog)
            // with the raw reason collapsed into "Technical details".
            const reason = lnurlInfo.reason
              || this.$t('The server did not respond or the link is no longer valid');
            resolved = false;
            this.failSendResolution(reason, fromField, { context: 'link', route: 'LUD-17 scan', attribution: lnurlInfo.attribution });
            return;
          }

          if (lnurlInfo.lnurlType === 'withdrawRequest') {
            if (this.paymentOnly) {
              resolved = false;
              this.failSendResolution(this.$t('This link cannot be used for a payment. Ask the recipient for a payment request.'), true, { retryable: false });
              return;
            }
            // LNURL-withdraw: set up withdraw flow
            this.resetWithdrawState();

            // LUD-14: a withdrawRequest carrying a balanceCheck URL is a
            // voucher, not a one-shot code. Remember it (and whatever it
            // rotated to) so what is left stays visible after a partial
            // withdrawal, instead of living on a paper slip. Best effort —
            // tracking must never stand between the user and their money.
            const voucher = await this.withdrawVouchersStore.track(lnurlInfo)
              .catch((err) => console.warn('[vouchers] could not track:', err));
            if (!alive()) return;

            // Pre-fill the redeem sheet with the amount the user intended to
            // receive, instead of opening at 0. Two sources feed this:
            //   - live: the Receive modal is still open (NFC tap or paste while
            //     viewing it) — read its current intended amount directly.
            //   - deferred: the user tapped "Redeem", which closed the modal
            //     before this scan — handleScanWithdraw stashed the amount.
            // Either way, close the modal so the redeem sheet never stacks on
            // top of it.
            let receiveAmount = deferredWithdrawTargetSats;
            if (this.showReceiveModal) {
              receiveAmount = this.$refs.receiveModal?.intendedReceiveSats || null;
              this.showReceiveModal = false;
            }

            this.pendingPayment = {
              ...paymentData,
              type: 'lnurl_withdraw',
              lnurl: paymentData.data,
              ...lnurlInfo,
              voucherId: voucher?.id || null,
              amount: lnurlInfo.fixedAmountSats || 0,
              description: lnurlInfo.defaultDescription,
              receiveAmount
            };
          } else {
            // The validated terms are independent of the eventual wallet.
            // Reuse them for NWC too: resolving a recipient must not require
            // a working preferred wallet or issue a second metadata request.
            this.pendingPayment = {
              ...paymentData,
              lnurl: paymentData.data,
              ...lnurlInfo,
            };
          }
        } else if (paymentData.type === 'lightning_address' && paymentData.data) {
          // An address on the provider's domain is a till code however it
          // came (pasted, a link): paid, shown and kept as one.
          if (paymentData.source !== SA_RETAIL_SOURCE && isTillAddress(paymentData.data)) {
            paymentData = { ...paymentData, source: SA_RETAIL_SOURCE, merchant: { id: 'provider', displayName: null }, randAmount: null };
          }

          // Fetch LNURL info for all wallet types
          const { answeredAs, ...lnurlInfo } = await this.fetchLightningAddressInfo(paymentData.data);
          if (!alive()) return;
          // Its service knew the address only in lower case ("Buhogo@" from a
          // contact or a profile): that spelling is shown, paid and kept.
          if (answeredAs && answeredAs !== paymentData.data) paymentData = { ...paymentData, data: answeredAs };

          // NIP-05 fallback. A name@domain that didn't resolve as a Lightning
          // Address (empty lnurlInfo) might be a NIP-05 identifier instead —
          // resolve it to the lud16 on the person's Nostr profile and pay that.
          // Lightning-address interpretation always wins; this only rescues a
          // miss. Skipped for till codes (no one has a profile there), and guarded
          // (_nostrResolved + address-changed) so it runs once and can't loop.
          if (!lnurlInfo.minSendable
              && !paymentData._nostrResolved
              && paymentData.source !== SA_RETAIL_SOURCE) {
            const rescued = await this.resolveNostrTarget(paymentData.data);
            if (!alive()) return;
            if (rescued && rescued.address && rescued.address !== paymentData.data) {
              delegated = true; // the recursive call owns resolving / close / error
              return this.onPaymentDetected({
                ...paymentData,
                type: rescued.kind,        // 'lightning_address' | 'lnurl'
                data: rescued.address,
                _nostrResolved: true,
                nostrPubkey: rescued.pubkey,
                nostrNpub: rescued.npub,
                nostrProfile: rescued.profile,
                nostrProfileEvent: rescued.profileEvent,
                nostrRelayHints: rescued.relayHints,
                sendingWalletId: requestedWalletId,
              }, lookup);
            }
          }

          // The address didn't resolve as a Lightning Address, and the NIP-05
          // rescue found nothing either: fail early, in the field, rather than
          // open a confirm sheet that can only fail at send time. A transport
          // failure (timeout, DNS, CORS on web) carries its own reason: the
          // address may be perfectly valid, so don't claim it doesn't exist
          // (mirrors the bech32-LNURL branch above). A till code says what
          // the provider answered, or that it did not (utils/merchantQR).
          if (!lnurlInfo.minSendable) {
            resolved = false;
            if (paymentData.source === SA_RETAIL_SOURCE) {
              // A code whose address cannot be asked for (a line break or a
              // backslash in it) never left the phone: trying again cannot help.
              const { reason, attribution } = lightningAddressUrl(paymentData.data)
                ? describeTillLookupFailure(lnurlInfo, this.$t.bind(this))
                : { reason: describeMerchantFailure(MERCHANT_FAILURE.UNSUPPORTED_QR_CODE, this.$t.bind(this)), attribution: null };
              this.failSendResolution(reason, fromField, { attribution });
              return;
            }
            const reason = lnurlInfo.error && lnurlInfo.reason ? lnurlInfo.reason : this.$t("We couldn't find this payment address");
            this.failSendResolution(reason, fromField, { attribution: lnurlInfo.error ? lnurlInfo.attribution : null });
            return;
          }

          // Keep the checked callback, limits and metadata for every rail.
          // NWC can use these exact terms without another metadata fetch.
          this.pendingPayment = {
            ...paymentData,
            lightningAddress: paymentData.data,
            ...(this.walletTypeOf(payerFor(lnurlInfo.fixedAmountSats || 0)) === 'nwc' ? { address: paymentData.data } : {}),
            ...lnurlInfo,
          };

          // A till code: the store as the provider names it (its logo only
          // where the store's own network carries it), and the rand amount
          // printed in the code itself (utils/merchantQR.readEmvAmount).
          if (paymentData.source === SA_RETAIL_SOURCE) {
            const merchant = tillMerchant(paymentData.merchant, lnurlInfo.description, this.$t('Store'));
            this.pendingPayment.merchant = merchant;
            this.pendingPayment.description = merchant.displayName;

            const randAmount = typeof paymentData.randAmount === 'string' && /^\d{1,10}\.\d{2}$/.test(paymentData.randAmount)
              ? paymentData.randAmount
              : null;
            this.pendingPayment.zarAmount = randAmount;
            // The provider's price when its range only spreads with the rate:
            // the sheet opens with it filled in (paymentSheetProps).
            const prefillSats = this.pendingPayment.fixedAmountSats
              ? null
              : tillPrefillSats(this.pendingPayment.minSendable, this.pendingPayment.maxSendable);
            if (prefillSats) this.pendingPayment.prefill = { ...this.pendingPayment.prefill, amountSats: prefillSats };

            // Insufficient balance check: the fixed amount, the one filled in,
            // or the only one the range allows. Never an amount left over from
            // an earlier payment.
            const paymentSats = this.pendingPayment.fixedAmountSats ||
              prefillSats ||
              (this.pendingPayment.minSendable === this.pendingPayment.maxSendable
                ? Math.floor(this.pendingPayment.minSendable / 1000)
                : 0);
            // It is the paying wallet that has to cover it: with several
            // wallets the default pick passes over one that cannot.
            // Only a known balance can say no (an unknown one is not 0).
            const payerBalance = this.walletBalanceOf(payerFor(paymentSats));
            if (!this.paymentOnly && paymentSats > 0 && payerBalance !== null && paymentSats > payerBalance) {
              resolved = false; // keep the sheet open; the notify explains why
              this.$q.notify({
                type: 'negative',
                message: this.$t('Insufficient balance'),
                caption: this.$t('You need {amount} but only have {balance}', {
                  amount: formatSats(paymentSats, { bip177: this.walletStore.useBip177Format !== false }),
                  balance: formatSats(payerBalance, { bip177: this.walletStore.useBip177Format !== false })
                }),
              });
              return;
            }
          }
        } else if (invoiceOnly || (paymentData.type === 'spark_address' && paymentData.data)) {
          // A spark-prefixed string is either a durable address or a signed
          // one-time invoice; the prefix cannot tell them apart. Decode to
          // route correctly — transfer() rejects invoice strings by design.
          let dest;
          try {
            dest = decodeSparkDestination(paymentData.data);
            if (invoiceOnly && dest.kind === 'address') throw new Error('Expected a Spark invoice');
          } catch (decodeErr) {
            console.warn('Spark destination decode failed:', decodeErr?.message);
            resolved = false;
            this.failSendResolution(this.$t('This payment code cannot be read.'), fromField, { retryable: false });
            return;
          }

          if (dest.kind === 'address') {
            this.pendingPayment = {
              ...paymentData,
              sparkAddress: paymentData.data
            };
          } else {
            // Refuse what can never be paid before the sheet opens. Sender
            // pinning is only decided here when we know our own identity
            // key; otherwise the check runs again at pay time against the
            // connected wallet. "Own" is the paying wallet's: the active
            // wallet's unless "Pay with" says otherwise.
            const requestedSats = paymentData.bip21
              ? this.requestAmountSats(paymentData)
              : Number(paymentData.fixedAmountSats) || 0;
            if (dest.amountSats && requestedSats && requestedSats !== dest.amountSats) {
              resolved = false;
              this.failSendResolution(this.$t('The amounts in this request do not match. Ask the recipient for a new one.'), fromField, { retryable: false });
              return;
            }
            const fixedAmountSats = dest.amountSats || requestedSats;
            const payerWalletId = payerFor(fixedAmountSats);
            const ownAddress = this.walletStore.getSparkAddress(payerWalletId);
            const problem = sparkInvoiceProblem(dest, {
              ownIdentityPublicKey: ownAddress
                ? identityPublicKeyFromSparkAddress(ownAddress)
                : null,
            });
            const choosePinnedSender = this.paymentOnly && ['sender_unknown', 'sender_mismatch'].includes(problem);
            if (problem && !choosePinnedSender && !(problem === 'sender_unknown' && !ownAddress)) {
              resolved = false;
              this.failSendResolution(this.sparkInvoiceProblemMessage(problem), fromField, { retryable: false });
              return;
            }

            const payerBalance = this.walletBalanceOf(payerWalletId);
            if (!this.paymentOnly && fixedAmountSats > 0 && payerBalance !== null && fixedAmountSats > payerBalance) {
              resolved = false;
              this.failSendResolution(this.$t('Insufficient balance'), fromField);
              return;
            }

            this.pendingPayment = {
              ...paymentData,
              // The durable receiver identity — what contacts, transaction
              // linking, and the confirm sheet's recipient lookup use. The
              // single-use invoice string never leaks into any of them.
              type: 'spark_invoice',
              sparkAddress: dest.receiverAddress,
              sparkInvoice: dest.invoice,
              sparkInvoiceExpiresAt: dest.expiresAt,
              fixedAmountSats,
              description: dest.memo || paymentData.description || '',
            };
          }
        } else if (paymentData.type === 'arkade_address' && paymentData.data) {
          // Arkade address payment (instant ark1 → ark1, near-zero fee)
          this.pendingPayment = {
            ...paymentData,
            arkadeAddress: paymentData.data
          };
        } else if (isPaidOnchain(paymentData.type) && paymentData.data) {
          // Bitcoin on-chain: Spark (L1 withdraw) or Arkade (Ramps offboard),
          // and only Spark for a silent payment address. The paying wallet must
          // be one that can, not necessarily the active one.
          // A request's amount (bitcoin:…?amount=0.0005) is paid as asked, like an invoice's.
          const fixedAmountSats = this.requestAmountSats(paymentData);
          const payerType = this.walletTypeOf(payerFor(fixedAmountSats));
          if (!this.paymentOnly && !canWalletPay(payerType, paymentData.type)) {
            resolved = false;
            this.failSendResolution(walletSwitchHint(paymentData.type, this.$t.bind(this)), fromField, { retryable: false });
            return;
          }
          this.pendingPayment = {
            ...paymentData,
            ...(fixedAmountSats ? { fixedAmountSats } : {}),
            bitcoinAddress: paymentData.data
          };
        } else {
          this.pendingPayment = paymentData;
        }

        // Nostr-profile enrichment for npub.cash-style addresses. Same
        // fire-and-forget contract: upgrades the recipient to the real person
        // (name + avatar) when relays answer, and does nothing on a miss.
        this.runNostrRecipientEnrichment(this.pendingPayment);

        // Dispatch by payload shape:
        //   - LNURL-Withdraw  → PaymentConfirmSheet, verb='redeem'
        //   - Everything else → PaymentConfirmSheet, verb='send'
        //     (on-chain included: Spark mounts the L1 fee panel in the
        //     sheet's extras slot, Arkade offboards via Ramps — one
        //     confirm surface regardless of backend)
        if (this.pendingPayment?.type === 'lnurl_withdraw') {
          // A redeem is a receive: no wallet "pays" it.
          this.sendingWalletId = null;
          this.withdrawReading = null;
          this.showWithdrawSheet = true;
        } else {
          // The payload is final: bind the paying wallet to it (a caller's
          // choice, else the default pick for the amount it fixes) in the same
          // tick it becomes visible, so nothing ever reads a payment whose
          // payer is still the previous one's.
          this.sendingWalletId = payerFor(this.getPaymentAmountForFee());
          this.showSendSheet = true;
        }
      } catch (error) {
        if (!alive()) return;
        console.error('Error processing payment:', error);
        resolved = false;
        if (fromField) {
          this.sendResolveError = this.$t("We couldn't process this. Check it and try again");
        } else {
          this.walletStore.showPaymentError(error, {
            context: 'payment',
            walletType: payerId !== null ? this.walletTypeOf(payerId) : this.walletStore.activeWalletType,
            route: 'Payment dispatch',
            t: this.$t.bind(this),
          });
        }
      } finally {
        // A cancelled/replaced lookup must never settle or reopen a newer
        // payment. Nested Nostr resolution owns its own final outcome.
        if (!alive()) {
          // An old Home/clipboard lookup must not stack its result over a
          // newer task. Its own field can stop spinning safely; a newer
          // lookup's keeps spinning for that one.
          if (!this.paymentOnly && lookup === this._paymentLookup) this.sendResolving = false;
          // Nor may its card sheet stay up with nothing left to answer it.
          if (cardRead && this.withdrawReading?.id === cardRead) {
            this.withdrawReading = null;
            this.showWithdrawSheet = false;
          }
          return;
        }
        if (this.paymentOnly && !delegated) {
          // A service's own words are said as the service's.
          const message = this.sendResolveSource && this.sendResolveError
            ? `${this.sendResolveSource}: ${this.sendResolveError}`
            : this.sendResolveError;
          this.finishContextualPreparation(resolved, resolved ? null : { message, retryable: !this._sendResolveFinal });
        }
        // The nested NIP-05 rescue call already settled the outcome (closed the
        // sheet or set the inline error); don't clobber it from the outer call.
        // A card read that led nowhere (an error, or not a withdrawal after
        // all) takes its sheet down; the error, if any, is already up.
        if (this.withdrawReading) {
          this.withdrawReading = null;
          this.showWithdrawSheet = false;
        }
        if (!delegated) {
          this.sendResolving = false;
          // Close the Send sheet only on success; failures stay open so the
          // user sees the inline error and can fix the input in place.
          if (resolved && fromField) this.showSendModal = false;
          // A payment another screen handed over that led nowhere goes back
          // there (the error is app-wide), instead of leaving the return
          // pending for some later, unrelated send.
          if (!resolved && !fromField) this.returnAfterPayment();
        }
      }
    },

    /**
     * Merchant verification (Branta), send side: services/brantaVerification.js.
     *
     * A payment Branta can check opens its confirm sheet in the CHECKING
     * state: the recipient row holds its place and the commit control
     * waits. The sheet settles once, on the answer or after BRANTA_HOLD_MS,
     * so nothing changes under a finger:
     *   - verified: the business becomes the recipient, with its seal;
     *   - no answer, a miss or an error: the normal recipient, nothing more;
     *   - a changed code: the sheet stops the payment. This one answer still
     *     counts after the hold, until the payment is on its way.
     * Your own users' invoices (`firstParty`) and till codes are not
     * looked up: they are never on Branta.
     *
     * The page only tells the review who pays what. The result is read
     * from `pendingPayment.branta`.
     */
    brantaReview() {
      if (!this._brantaReview) {
        this._brantaReview = createBrantaReview({
          payment: () => this.pendingPayment,
          busy: () => this.isSendingPayment || this._paymentDisposed,
          gone: () => !!this._paymentDisposed,
          enabled: () => !!this.bitcoinPrefsStore?.brantaVerificationEnabled,
          excluded: payment => !!payment.firstParty || payment.source === SA_RETAIL_SOURCE,
          walletId: () => this.getSendingWallet()?.id,
          walletType: () => this.getSendingWalletType(),
          amount: () => this.payingAmountSats,
          confirming: value => { this.brantaConfirming = value; },
        });
      }
      return this._brantaReview;
    },

    /** What a verified payment keeps on its transaction; null when not verified. */
    brantaReceipt(payment) {
      return this.brantaReview().receipt(payment);
    },

    /** Drop the lookup of a payment that was sent, cancelled or replaced. */
    cancelBrantaLookup() {
      this._brantaReview?.cancel();
    },

    /**
     * A send that stopped for another look, before any debit: the commit
     * control returns and one plain line on the sheet says why.
     */
    returnToReview(reason) {
      this.$refs.sendSheetRef?.resetSlide();
      if (!reason || !this.pendingPayment) return;
      if (reason === 'spark_request') {
        this.cancelBrantaLookup();
        this.pendingPayment.branta = { status: BRANTA_STATUS.NONE };
        this.reviewNotice = this.$t('The payment request changed. Ask the recipient for a new one.');
        return;
      }
      if (reason === 'fee') {
        // The route costs more than the quote on the sheet: the new quote
        // replaces it there, and nothing is paid until it is confirmed.
        this.reviewNotice = this.$t('The Bitcoin fee changed. Review the updated fee and try again.');
        void this.updateFeeEstimate({ force: true });
        return;
      }
      this.reviewNotice = reason === 'changed'
        ? this.$t('The recipient changed. Review it before sending.')
        : this.$t('The business check is not available right now. Review the payment before sending.');
    },

    /**
     * Announce a sent payment on the EventBus (`payment:sent`, see utils/eventBus.js).
     *
     * The wallet page does not know who asked for the payment; listeners that
     * do (the contact chat's announcer) recognise their own `context`. A
     * listener that throws must never turn a payment that went through into an
     * error screen, so this swallows everything.
     */
    /** The payment hash of a BOLT-11 invoice; null when there is none or it does not decode. */
    paymentHashOf(invoice) {
      if (!invoice) return null;
      try {
        return new Invoice({ pr: invoice }).paymentHash || null;
      } catch {
        return null;
      }
    },

    /**
     * Tell the address book a saved contact was paid (Quick pay, "Last
     * paid"). Best effort: it is never part of how the payment ended.
     */
    recordContactPayment(contactId) {
      if (!contactId) return;
      try {
        Promise.resolve(this.addressBookStore.recordPayment(contactId))
          .catch((err) => console.warn('[wallet] could not record the payment for Quick pay:', err?.message || err));
      } catch (err) {
        console.warn('[wallet] could not record the payment for Quick pay:', err?.message || err);
      }
    },

    emitPaymentSent(payload) {
      // The debit may finish after an identity switch. Its old chat context
      // must never be announced using the newly active identity's signer.
      if (!this.isPaymentIdentityCurrent()) return;
      try {
        EventBus.emit(PAYMENT_SENT, payload);
      } catch (error) {
        console.warn('[wallet] a payment:sent listener failed:', error?.name || 'Error');
      }
    },

    /**
     * True when the amount may be sent, else why not. The sheet holds its
     * slide back for the same limits (amountLimitState), so this is the
     * last check; a refusal here is said on the review (confirmPayment).
     */
    validatePaymentAmount(amount) {
      if (!this.pendingPayment) return 'No payment details';

      const amountNum = parseFloat(amount);
      if (isNaN(amountNum) || amountNum <= 0) {
        return 'Amount must be greater than 0';
      }

      // Use minSats/maxSats from lightning.js if available
      const minSats = this.pendingPayment.minSats || (this.pendingPayment.minSendable ? Math.ceil(this.pendingPayment.minSendable / 1000) : 1);
      const maxSats = this.pendingPayment.maxSats || (this.pendingPayment.maxSendable ? Math.floor(this.pendingPayment.maxSendable / 1000) : APP_MAX_PAYMENT_SATS);

      // Convert to sats if user is entering in fiat
      let satsToValidate = amountNum;
      if (this.sendDenomination === 'fiat') {
        const converted = fiatRatesService.convertFiatToSatsSync(amountNum, this.preferredFiatCurrency);
        if (converted === null) return 'Exchange rate unavailable';
        satsToValidate = converted;
      }

      if (satsToValidate < minSats) {
        return this.$t('Minimum is {amount}', { amount: formatAmount(minSats, this.walletStore.useBip177Format) });
      }

      if (satsToValidate > maxSats) {
        return this.$t('Maximum is {amount}', { amount: formatAmount(maxSats, this.walletStore.useBip177Format) });
      }

      return true;
    },

    async confirmPayment(fee = null) {
      if (!this.canConfirmPayment) {
        // An amount outside the limits is never dropped without a word: it
        // goes back to the review with the limit said.
        const verdict = this.sendAmountSats > 0 && !this.sendPayout ? this.validatePaymentAmount(this.paymentAmount) : true;
        if (verdict !== true) this.reviewNotice = verdict;
        return;
      }
      if (this.getSendingWalletType() === 'arkade' && this.pendingPayment?.bitcoinAddress && !this.sendSheetCommitGate) return;

      this.isSendingPayment = true;
      // The wallet that pays - the "Pay with" choice, else the active wallet -
      // read once, up front: from here to the metadata writes the payment is
      // bound to it, whatever the UI does meanwhile. It is never made active.
      const sendingWalletId = this.getSendingWallet()?.id || this.activeWallet?.id || null;
      const walletType = this.walletTypeOf(sendingWalletId);
      // The refund address is bound the same way: the one on the row now is
      // the one that goes, and the only one a refusal can be about. A till's
      // address goes only to the till's own service: if its terms name
      // another callback by the time the invoice is asked for, the request
      // stops (utils/lnurlPay.js).
      // The payment itself is bound the same way: this object, from here to
      // its result. The executors and everything after them read it, never
      // whatever is on the sheet by then.
      const payment = this.pendingPayment;
      const payout = this.sendPayout;
      const refundShown = this.payerRule.show;
      const refundPurpose = this.payerRule.purpose;
      const refundAddress = this.refundAddress;
      const payerData = refundAddress
        ? { identifier: refundAddress, ...(refundPurpose === PAYER_ADDRESS_PURPOSE.REFUND ? { onlyTo: isMerchantProviderUrl } : {}) }
        : null;

      // Lifted out of the try block so the catch can hand the
      // attempted amount to the payment-error dialog (used by the
      // insufficient-funds enhancer to break the upstream total into
      // send + fee).
      let amount = null;

      try {
        // A request that has run out is said so in BuhoGO's words, before
        // any wallet is asked to pay it and answers in its own.
        if (Number.isFinite(payment.invoiceExpiresAt) && payment.invoiceExpiresAt > 0 && Date.now() >= payment.invoiceExpiresAt) {
          throw ownWordsError(this.$t('This payment request has expired. Ask for a new one.'));
        }

        // Determine the amount to send
        if (this.needsAmountInput && this.paymentAmount) {
          // Variable amount - convert to sats if user entered in fiat
          amount = this.sendAmountSats;
        } else if (payment.fixedAmountSats) {
          // Fixed-amount LNURL/Lightning Address - use fixedAmountSats from lightning.js
          amount = payment.fixedAmountSats;
        } else if (payment.amount > 0) {
          // Fixed amount invoice
          amount = payment.amount;
        } else if ((payment.type === 'lnurl' ||
                    payment.type === 'lnurl_pay' ||
                    payment.type === 'lightning_address') &&
                   payment.minSendable === payment.maxSendable) {
          // Fallback: calculate fixed amount from minSendable
          amount = Math.floor(payment.minSendable / 1000);
        }

        const comment = this.paymentComment || null;


        let result;

        // Route the payment by the type of the wallet that pays, and hand each
        // executor that wallet's id: it connects that wallet on demand and
        // sends through its provider, so the active wallet is never involved.
        // Written down before the wallet is asked, and handed over through
        // the one tracked send: a retry of this payment never pays twice,
        // also after the app was in the background or closed mid-send.
        const openSend = describeSend({
          payment, walletId: sendingWalletId, walletType, amountSats: amount, payout,
          invoice: payment.invoice ? readInvoice(payment.invoice) : null,
          context: this.paymentIntent?.context || 'send',
        });
        if (openSend) openSend.fee = fee;
        result = await this.walletStore.trackedSend(openSend, (hand) => {
          if (walletType === 'spark') return this.sendSparkPayment(amount, comment, payout, sendingWalletId, payerData, payment, hand);
          if (walletType === 'arkade') return this.sendArkadePayment(amount, comment, payout, sendingWalletId, payerData, payment);
          if (walletType === 'lnbits') return this.sendLNBitsPayment(amount, comment, payout, sendingWalletId, payerData, payment, hand);
          return this.sendNWCPayment(amount, comment, sendingWalletId, payerData, payment, hand);
        });
        // How the send ended, read once (utils/paymentOutcome.js). A wallet
        // that hands back a failed payment has said it was not made.
        const outcome = outcomeOfResult(result);
        if (outcome === PAYMENT_OUTCOME.FAILED) {
          throw Object.assign(new Error('The wallet marked the payment as failed'), { code: PAYMENT_FAILED });
        }
        // Paid, or still on its way: the two ends the screens below tell apart.
        const isCompletedSend = outcome === PAYMENT_OUTCOME.SETTLED;
        const status = isCompletedSend ? 'completed' : 'pending';

        // What went to the recipient, as the one whole figure the success
        // screen and the records use. The wallet's own report of the payment
        // wins where it gives one (a Spark wallet: the figure History lists).
        // Else the invoice's amount: in the recipient's currency that is the
        // estimate confirmed plus the service's fee. Else the amount
        // confirmed (requestPayInvoice holds the invoice to it), which for a
        // request is its amount as decoded (utils/lightningInvoice.js).
        const sentSats = [result?.amountSats, result?.invoiceSats].map(Number)
          .find((sats) => Number.isSafeInteger(sats) && sats > 0) ?? amount;
        // Where a refund goes, as the request path reports it went (none
        // when the service no longer asked): kept for Transaction Details.
        // An address that only said who paid is not a refund address.
        const sharedRefundAddress = refundPurpose === PAYER_ADDRESS_PURPOSE.REFUND && typeof result?.payerData?.identifier === 'string'
          ? result.payerData.identifier
          : null;


        // LUD-09: the recipient may have returned a successAction alongside the
        // invoice (a post-payment message, link, or AES-encrypted secret).
        // Resolve it now — decrypting the `aes` variant with this payment's
        // preimage — into a display-ready, storage-friendly object. This never
        // throws: a decrypt failure degrades to a flagged state and never
        // blocks the success screen.
        const successAction = await resolveSuccessAction(result?.successAction, result?.preimage);

        // Address-book context: do we know this recipient, and is the
        // recipient saveable at all? Computed up-front because both the
        // pending-link queue and the success modal depend on it.

        // LUD-11: the service said this LNURL is reusable (disposable: false),
        // which makes it a durable handle on the recipient. It is stamped in
        // canonical lowercase bech32 so the address book, the tx-row avatar
        // and a contact's history resolve it through the same lookups a
        // Lightning address uses. When the service also names its Lightning
        // address (LUD-06 text/identifier), that is the address to keep: it
        // is what other apps and the shared contacts understand. A one-shot
        // link stamps nothing. Pending sends keep their identity for settlement.
        const payLink = canonicalLnurl(result?.payLink);
        let recipientAddress = this.getRecipientAddress(payment);
        let recipientAddressType = this.getRecipientAddressType(payment);
        const isServiceSend = !recipientAddress && !!payLink;
        const serviceMeta = isServiceSend ? (result?.serviceMeta || payment.serviceMeta || null) : null;
        const serviceDomain = isServiceSend ? lnurlDomain(payLink) : '';
        const serviceName = isServiceSend ? serviceTitle(serviceMeta, serviceDomain) : '';
        if (isServiceSend) {
          const identity = serviceIdentity(payLink, serviceMeta);
          recipientAddress = identity.address;
          recipientAddressType = identity.addressType;
        }
        const addressNostrIdentity = npubFromLightningAddress(
          payment.lightningAddress,
        );
        const recipientNostrPubkey = payment.nostrPubkey
          || addressNostrIdentity?.pubkey
          || null;
        const recipientNostrNpub = payment.nostrNpub
          || addressNostrIdentity?.npub
          || null;
        const isNostrSend = !!recipientNostrPubkey;
        // Identity matching is canonical. An existing Nostr contact may use a
        // different destination than the address paid today, so address-only
        // matching would incorrectly offer a duplicate save.
        const existingContact = (
          recipientAddress
            ? this.addressBookStore.findContactByAddress(recipientAddress)
            : null
        ) || (
          recipientNostrPubkey
            ? this.addressBookStore.findContactByPubkey(recipientNostrPubkey)
            : null
        );
        // A paid invoice has no address to find the contact by: the chat names it.
        const invoiceContactId = payment.type === 'lightning_invoice' && payment.paymentContactId
          && this.addressBookStore.getEntryById(payment.paymentContactId)
          ? payment.paymentContactId : null;
        // What Pay again may pay later, kept only on a payment it can prove.
        const payAgain = this.payAgainRecordFor({ result, amount, payLink, walletType, isNostrSend, payment, payout });
        // A plain Bitcoin address is a lasting destination too: Pay again
        // already decided it is one (never a checkout's address for one
        // order, a till or a verified business). It carries no address stamp
        // (see below), so it only finds its contact and offers the save.
        const paidOnchain = !!payAgain && isPaidOnchain(payAgain.addressType);
        const onChainAddress = paidOnchain ? canonicalContactAddress(payAgain.address, payAgain.addressType) || null : null;
        const onChainContact = onChainAddress ? this.addressBookStore.findContactByAddress(onChainAddress) : null;
        const saveAddress = recipientAddress || onChainAddress;
        const shouldOfferSave = isCompletedSend && !!(saveAddress && !existingContact && !onChainContact);
        // Quick pay and "Last paid" move once a payment to a saved contact
        // went through; a payment still on its way is dated by History later.
        const paidContactId = existingContact?.id || invoiceContactId || onChainContact?.id || null;
        if (isCompletedSend && this.isPaymentIdentityCurrent()) this.recordContactPayment(paidContactId);
        const tillStoreName = payment.source === SA_RETAIL_SOURCE ? (payment.merchant?.displayName || null) : null;
        const recipientLabel = isServiceSend && !existingContact
          ? serviceName
          : this.getRecipientDisplayLabel(existingContact || onChainContact, payment);

        // LUD-21 fiat delivery: only meaningful for a recognized fiat-payout
        // provider (ChapSmart/Tando/Bitzed) — an ordinary LNURL/LUD-21 endpoint
        // returns a `verify` URL too, but has no fiat leg to confirm, so we must
        // NOT drive the "delivery" UI for it. Also skip pending sends (nothing
        // has settled to deliver yet). `result.verify` is already same-domain
        // validated at the fetch boundary. The actual poll is owned by
        // openSendSuccess so its lifecycle (start/abort) lives in one place.
        const isPayoutProvider = !!recipientAddress && !!matchLnAddressService(recipientAddress);
        const verifyUrl = (isCompletedSend && isPayoutProvider) ? (result?.verify || null) : null;

        // Queue a pending link by recipient address + amount + send
        // time. The next tx-list refresh drains the queue and stamps
        // the newly observed outgoing tx — wallet-agnostic, so it
        // works the same for Spark (transfer id ≠ payment id), LNbits
        // (payment_hash directly), and NWC (only `preimage` comes
        // back) without us having to know which provider is active.
        //
        // We queue for ANY saveable recipient, not just known contacts,
        // and carry contactId only when we already have it. The address
        // is stamped durably on the tx so a contact added later still
        // resolves live against this payment.
        // Payment-rail source for the history UI's chip/type row. A fiat
        // payout provider is the phone-number rail; a send that resolved a
        // Nostr identity (bare npub/nprofile/NIP-05, or an npub-handle
        // address) is the Nostr rail. Plain Lightning sends carry none.
        const paymentSource = isPayoutProvider ? 'phone' : (isNostrSend ? 'nostr' : null);

        // A verified business stays with the payment (History, details).
        const merchantVerification = this.brantaReceipt(payment);
        // An on-chain send has no address stamp to be matched by, so its
        // Pay again record waits on its own for the payment's id.
        if (paidOnchain) this.queueOnChainPayAgain(payAgain, result?.id, sendingWalletId);
        const addressPayAgain = paidOnchain ? null : payAgain;

        if (invoiceContactId && !existingContact) {
          try {
            await this.transactionMetadataStore.enqueuePendingContactLink({
              contactId: invoiceContactId,
              amountSats: sentSats,
              perPayment: true,
              walletId: sendingWalletId,
            });
          } catch (err) {
            console.warn('[wallet] could not queue contact link:', err);
          }
        } else if (recipientAddress || successAction || verifyUrl || paymentSource || merchantVerification || payLink || sharedRefundAddress || tillStoreName) {
          try {
            // A resolved Nostr send carries the person's avatar + display
            // name so the tx row/hero show who was actually paid instead of
            // a raw address. Both null for every other rail.
            let counterpartyAvatar = null;
            let counterpartyLabel = null;
            if (isNostrSend) {
              const npub = recipientNostrNpub;
              const picture = sanitizeImageUrl(payment.nostrProfile?.picture) || null;
              counterpartyAvatar = { kind: 'nostr', npub, picture };
              counterpartyLabel = profileDisplayName(payment.nostrProfile) || shortenNpub(npub) || null;
            } else if (tillStoreName) {
              // A till payment: the store's name on the row, never the code.
              counterpartyLabel = tillStoreName;
            } else if (isServiceSend) {
              // A storeable service: its LUD-06 name on the row, and its logo
              // resolved live from the local image registry by address, so
              // the tx list shows who was paid before any contact is saved.
              counterpartyLabel = serviceName || null;
              counterpartyAvatar = { kind: 'service', address: recipientAddress };
              this.rememberServiceImage(recipientAddress, serviceMeta);
            }
            await this.transactionMetadataStore.enqueuePendingContactLink({
              contactId: existingContact?.id || null,
              recipientAddress,
              amountSats: sentSats,
              // Ride the same deferred queue to durably stamp the recipient's
              // LUD-09 message onto the outgoing tx once it surfaces in history.
              successAction,
              // Persist the LUD-21 verify URL too, so Transaction Details can
              // re-confirm delivery (receipt + recipient) when viewed later.
              verifyUrl,
              // LUD-11 reusable LNURL — Transaction Details turns it into
              // "Pay again" instead of asking for the QR a second time.
              payLink,
              source: paymentSource,
              // Nostr and service sends — the counterparty's name (title)
              // and avatar; null for every other rail.
              label: counterpartyLabel,
              counterpartyAvatar,
              // Branta-verified sends only: the business, for History and details.
              merchantVerification,
              // The ids that prove which payment it was: what the wallet
              // returned, and the invoice's own hash (some wallets return
              // only a preimage their history never shows).
              merchantProof: merchantVerification
                ? [result?.id, result?.payment_hash, result?.paymentHash, result?.preimage, this.paymentHashOf(payment.invoice)]
                : [],
              payAgain: addressPayAgain,
              // The address a refund goes to (LUD-18), as it was sent.
              refundAddress: sharedRefundAddress,
              // The wallet this send went out on, so the link is only ever
              // drained by that wallet's own tx-list refresh.
              walletId: sendingWalletId,
              // Spark's invoice result carries the history payment ID even
              // while pending. Never match it to a different, later payment.
              transactionId: merchantVerification ? result?.id || result?.payment_hash || result?.paymentHash || null : (walletType === 'spark' && payLink ? result?.id || null : null),
            });
          } catch (err) {
            console.warn('[wallet] could not queue contact link:', err);
          }
        }

        // Stash the save-contact payload BEFORE clearing pendingPayment,
        // so the modal's "Save to Contacts" button has everything it
        // needs even after the input state is reset. `saveContactData`
        // is what the existing save dialog already reads.
        if (shouldOfferSave) {
          const profile = payment.nostrProfile || null;
          const profileEvent = payment.nostrProfileEvent || null;
          const nostrIdentity = recipientNostrPubkey && recipientNostrNpub && profileEvent
            ? {
                pubkey: recipientNostrPubkey,
                npub: recipientNostrNpub,
                profile,
                profileEvent,
                relayHints: Array.isArray(payment.nostrRelayHints)
                  ? payment.nostrRelayHints
                  : [],
              }
            : null;
          this.saveContactData = {
            address: saveAddress,
            addressType: onChainAddress && !recipientAddress ? payAgain.addressType : recipientAddressType,
            name: '',
            notes: '',
            // LUD-11 storeable service: what it said about itself (LUD-06),
            // kept on the entry so the address book can show it as a service.
            service: isServiceSend
              ? {
                  name: serviceName,
                  identifier: serviceMeta?.identifier || null,
                  payLink,
                  domain: serviceDomain,
                  reusable: true,
                  seenAt: Date.now(),
                }
              : null,
            // Carry the amount so the post-save handler can queue a
            // pending contact link against the same outgoing tx the
            // existing-contact path uses.
            amountSats: sentSats,
            nostrIdentity,
            // ... and the wallet that sent it: that is the history the link
            // belongs to, whichever wallet is active by the time Save is tapped.
            walletId: sendingWalletId,
            // An on-chain send is found in History by its id only.
            transactionId: onChainAddress && !recipientAddress ? (result?.id || null) : null,
          };
        }

        // Snap the CTA to its completed state (fill -> 100% + check) while the
        // recipient payload is still intact, and let that brief micro-
        // interaction play. This is the bridge from the send CTA to the
        // confirmation screen.
        // Tell whoever handed this payment over (the contact chat): a settled
        // one is announced, one still routing is only recorded (it may fail),
        // so a request it pays is never offered for paying twice.
        this.emitPaymentSent({
          contactId: existingContact?.id || invoiceContactId,
          destination: recipientAddress || payment.invoice || null,
          amountSats: sentSats,
          preimage: result?.preimage || null,
          sendingWalletId,
          note: comment,
          context: payment.paymentContext || null,
          status: isCompletedSend ? 'completed' : 'pending',
          paymentHash: result?.paymentHash || result?.payment_hash || this.paymentHashOf(payment.invoice),
        });

        const followup = paymentFollowup({ walletId: sendingWalletId, walletType, result, invoiceHash: this.paymentHashOf(payment.invoice) });
        await this.keepLinkDescription(payment, followup);

        this.sendDidSucceed = true;
        await new Promise((resolve) => setTimeout(resolve, 450)); // CTA completion beat

        // Surface the success screen FIRST, then tear the sheet down BEHIND it
        // — clearing pendingPayment while the sheet is still visible is what
        // used to flash the generic "Recipient" fallback. The Spark provider's
        // polling already resolved to a terminal status by now; a 60s timeout
        // without settling lands on PENDING with softer "still routing" copy.
        this.openSendSuccess({
          amount: sentSats,
          recipient: recipientLabel,
          followup,
          status,
          showSaveContact: shouldOfferSave,
          successAction,
          verifyUrl,
          verifiedBusiness: merchantVerification,
          feeSats: result?.fee,
        });

        this.clearSendSheet();

        // The payment is over: the next one must not open as "sending" while
        // this wallet's balance is still being read (a read can hang).
        this.isSendingPayment = false;
        // Refresh the balance behind the now-visible success screen: the
        // paying wallet's, which is the active one unless "Pay with" said so.
        Promise.resolve(this.refreshPayerBalance(sendingWalletId))
          .catch((error) => console.warn('Could not refresh the balance after the payment:', error?.message || error));

      } catch (error) {
        if (error?.code === PAYMENT_REVIEW_REQUIRED) {
          this.returnToReview(error.reason);
          return;
        }
        if (error?.code === 'PAYMENT_REVIEW_CLOSED') {
          if (this.pendingPayment === payment) {
            this.clearSendSheet();
            this.returnAfterPayment();
          }
          return;
        }
        console.error('Payment failed:', error);
        // Handed to the wallet, and nobody has said how it ended: it may have
        // gone through, so it is neither failed nor offered for another try.
        if (outcomeOfError(error) === PAYMENT_OUTCOME.UNKNOWN) {
          this.finishUnconfirmedPayment(payment, error, { amount, comment: this.paymentComment || null, sendingWalletId, walletType });
          return;
        }
        // The service turned down the refund address, or wants one: said on
        // the row, with the sheet open, and never tried again by itself (a
        // retry without the address would quietly give up the refund). Only
        // while this payment is still the one on the sheet: a refusal that
        // arrives after it closed is said in the usual dialog instead.
        if (this.showSendSheet && this.pendingPayment === payment && this.noteRefundRefusal(error, { shown: refundShown, sent: refundAddress })) {
          haptics.warning();
          return;
        }
        haptics.error();
        // The provider's refusal of a till code, in plain words where its
        // code has some; any other refusal stays in the service's own words.
        const tillReason = payment?.source === SA_RETAIL_SOURCE && isCounterpartyError(error)
          ? describeMerchantFailure(error.message, this.$t.bind(this))
          : null;
        this.walletStore.showPaymentError(error, {
          ...(tillReason ? { reason: tillReason } : {}),
          context: 'payment',
          walletType,
          walletName: this.getWalletById(sendingWalletId)?.name,
          route: this.routeLabelForPendingPayment(payment),
          amountSats: typeof amount === 'number' ? amount : undefined,
          t: this.$t.bind(this),
        });
      } finally {
        this.isSendingPayment = false;
      }
    },

    /**
     * Keep what a payment link says it is for with the payment made from
     * it: the invoice may carry only a hash of that text. This keeps the
     * words, not the link, so a single-use link is still never stored.
     */
    async keepLinkDescription(payment, followup) {
      const description = payment?.lnurl ? payRequestDescription(payment.metadata) : '';
      if (!description || !followup?.transactionId) return;
      await this.transactionMetadataStore.setDescriptionForTransaction(followup.transactionId, followup.walletId, description);
    },

    /**
     * A payment that was handed to the wallet and whose outcome nobody has
     * told. The sheet closes: its slide would ask for the same payment
     * again, and for an address or a link that is a second payment. Whoever
     * handed the payment over hears of it as still on its way, with the id
     * it can be found by, so a request it pays is settled or freed later and
     * never offered for paying twice meanwhile. One dialog says what to do.
     */
    finishUnconfirmedPayment(payment, error, { amount, comment, sendingWalletId, walletType }) {
      // Attention, not an error: nothing is known to have failed.
      haptics.warning();
      const route = this.routeLabelForPendingPayment(payment);
      if (payment) {
        this.emitPaymentSent({
          contactId: payment.paymentContactId || null,
          destination: payment.lightningAddress || payment.invoice || null,
          amountSats: amount,
          preimage: null,
          sendingWalletId,
          note: comment,
          context: payment.paymentContext || null,
          status: 'pending',
          paymentHash: error?.paymentHash || this.paymentHashOf(payment.invoice),
        });
        // It may turn up in History after all, and should then say what it was for.
        void this.keepLinkDescription(payment, paymentFollowup({ walletId: sendingWalletId, walletType, result: null, invoiceHash: error?.paymentHash }));
      }
      // Only while this payment is still the one on the sheet.
      if (this.pendingPayment === payment) {
        this.clearSendSheet();
        this.returnAfterPayment();
      }
      this.walletStore.showPaymentError(error, {
        context: 'payment',
        walletType,
        walletName: this.getWalletById(sendingWalletId)?.name,
        route,
        amountSats: typeof amount === 'number' ? amount : undefined,
        t: this.$t.bind(this),
      });
      // The balance tells part of the story; a read that fails changes nothing.
      Promise.resolve(this.refreshPayerBalance(sendingWalletId)).catch(() => {});
    },

    /**
     * The payment on the sheet is over (sent, unconfirmed or cancelled): the
     * sheet closes and nothing of it is left for the next one.
     */
    clearSendSheet() {
      this.showSendSheet = false;
      this.cancelBrantaLookup();
      this.pendingPayment = null;
      // The next payment starts from its own default pick, not this one's choice.
      this.sendingWalletId = null;
      this.paymentAmount = '';
      this.paymentComment = '';
      this.sendPayout = null;
      this.estimatedFee = null;
      this.estimatedFeeIsGuess = false;
      this.serverFeeLimitSats = null;
      this.isEstimatingFee = false;
      this.connectionNotice = '';
      this.sendDidSucceed = false;
      // On-chain state must not leak into the next open: a stale quote
      // would gate (or worse, price) a different payment.
      this.l1Fee = null;
      this.sendSheetAmountSats = 0;
    },

    /**
     * Short, debug-friendly label describing how the current
     * pendingPayment is being routed. Included in the technical
     * details panel of the global payment-error dialog so a copied
     * report tells a developer what path actually ran.
     */
    routeLabelForPendingPayment(p = this.pendingPayment) {
      if (!p) return null;
      if (p.bitcoinAddress)    return 'Bitcoin on-chain';
      if (p.sparkInvoice)      return 'Spark invoice';
      if (p.sparkAddress)      return 'Spark transfer';
      if (p.arkadeAddress)     return 'Arkade transfer';
      if (p.invoice)           return 'BOLT11 invoice';
      if (p.lightningAddress)  return 'Lightning Address';
      if (p.lnurl)             return 'LNURL-pay';
      if (p.type === 'lnurl_withdraw') return 'LNURL-withdraw';
      return p.type || null;
    },

    /**
     * PaymentConfirmSheet → confirm handler.
     *
     * The sheet validates the entered amount against its constraints
     * before emitting, so we trust the value and just bridge it into the
     * fields that `confirmPayment` reads. On failure we reset the slide
     * thumb so the user can try again without dismissing the sheet.
     */
    async onSendSheetConfirm({ amountSats, comment, payout = null, fee = null }) {
      if (this.sendInFlight() || this.isEstimatingFee || this.pendingPayment?.brantaMismatch) return;
      if (this.paymentOnly && (this.preparationState !== 'ready' || !this.isContextualAttemptCurrent() || !this.paymentSheetWalletCanPay || this.isSendingPayment)) return;
      if (this.pendingPayment) {
        this.reviewNotice = '';
        // Only a payment that is looked up waits for its check; any other
        // takes ownership below in this same tick.
        const review = this.brantaReview();
        const check = review.checks(this.pendingPayment) ? await review.accept(this.pendingPayment) : review.skip(this.pendingPayment);
        if (!check.ok) return this.returnToReview(check.reason);
      }
      // Acquire ownership synchronously, before an executor's first await.
      if (this.paymentOnly && this.paymentFlow.committed) return;
      if (this.paymentOnly) this.paymentFlow.setStage(this.paymentIntent.id, 'sending');
      // Home has no lease: this latch covers a second confirm that arrives
      // before the executor has marked itself busy.
      if (this.isSendingPayment || this._sendConfirming) return;
      this._sendConfirming = true;
      // Said app-wide from here until this send has ended, however it ends
      // and whether or not this page is still there (stores/paymentFlow.js).
      const sendEnded = this.paymentFlow.beginSend();
      try {
        // One prompt for Home and contextual payments, including Spark L1.
        // Leave the review intact until the phone approves this exact payment.
        if (this.walletStore.spendingCheckEnabled) {
          const payment = this.pendingPayment;
          const payer = this.payerWalletId;
          const binding = this.brantaBindingKey;
          const quote = this.isSparkL1Payment ? this.l1Fee : this.currentArkadeFeeQuote;
          this.verifyingPayment = true;
          const recipient = this.paymentSheetProps?.recipient?.name;
          const wallet = this.getSendingWallet()?.name;
          const details = recipient && wallet ? this.$t('{amount} to {recipient} from {wallet}', {
            amount: payout ? formatFiatAmount(payout.amount, payout.code) : this.formatAmountInline(amountSats),
            recipient, wallet,
          }) : '';
          const approved = await this.walletStore.authorizeSpending(this.$t('Confirm payment'), details);
          this.verifyingPayment = false;
          if (!approved || this._paymentDisposed || payment !== this.pendingPayment
            || payer !== this.payerWalletId || binding !== this.brantaBindingKey
            || quote !== (this.isSparkL1Payment ? this.l1Fee : this.currentArkadeFeeQuote)
            || !this.sendSheetCommitGate || !this.showSendSheet) {
            return this.returnToReview();
          }
        }
        // Spark on-chain rides its own submit lifecycle (withdrawal request
        // + background monitor), not the instant-payment pipeline.
        if (this.isSparkL1Payment) {
          await this.executeSparkL1Withdrawal(amountSats);
          // Submission is the existing on-chain task boundary; its provider
          // monitor continues independently and reports broadcast by notification.
          if (this.paymentOnly && !this.pendingPayment) this.returnAfterPayment();
          return;
        }

        this.paymentAmount = String(amountSats);
        this.paymentComment = comment || '';
        this.sendDenomination = 'sats';
        // Carry the LUD-21 local-currency request (if the sender denominated in
        // the recipient's currency) so the invoice fetch uses Option A.
        this.sendPayout = payout || null;

        await this.confirmPayment(fee);

        // On success confirmPayment plays the CTA completion animation, shows the
        // success screen, and closes the sheet itself. On failure pendingPayment
        // survives (its catch block doesn't rethrow) — reset the slide so the
        // user can retry without re-entering anything.
        if (this.pendingPayment !== null) {
          this.$refs.sendSheetRef?.resetSlide();
        }
      } finally {
        this.verifyingPayment = false;
        this._sendConfirming = false;
        sendEnded();
        // Validation/PIN may return before the executor ever marks itself busy.
        if (this.paymentOnly && this.paymentFlow.isCurrent(this.paymentIntent.id) && !this.isSendingPayment && this.paymentFlow.stage !== 'choosing-default') {
          this.paymentFlow.setStage(this.paymentIntent.id, this.showSendSuccess || this.showSaveContactDialog ? 'complete' : 'ready');
        }
      }
    },

    /**
     * A contact payment is over (done or cancelled): release it, so the screen
     * it was started from is in front again (HIG: a modal task returns where
     * it began). Home started its own payment and simply stays.
     */
    returnAfterPayment() {
      if (this.paymentOnly) this.paymentFlow.finish(this.paymentIntent.id);
    },

    /**
     * A till payment: a merchant code whose callback is on the provider's
     * own host (utils/merchantQR.isMerchantProviderUrl). Only there is a
     * refund address shared by default.
     */
    isTillPayment(p) {
      if (!p || p.source !== SA_RETAIL_SOURCE) return false;
      return p.callbackOnTillProvider === true || isMerchantProviderUrl(p.callback);
    },

    /** The domain of the service a payment goes to, for the row's footer. */
    payerServiceName(p) {
      if (p?.lightningAddress) return String(p.lightningAddress).split('@').pop().toLowerCase();
      return p?.lnurl ? lnurlDomain(p.lnurl) : '';
    },

    /** Forget the refund row's state: it belongs to one payment. */
    resetRefundAddress() {
      this.refundPick = null;
      this.refundEntered = null;
      this.refundProblem = null;
      this.refundRefusedAddress = null;
      this.refundRequiredByService = false;
      this.refundAwaitingPick = false;
    },

    /**
     * The person chose on the row: an address (listed, or typed in for this
     * payment) or, where the store allows it, none. Never mid-send.
     * @param {{ address?: string, entered?: boolean, declined?: boolean }} pick
     */
    onRefundPick(pick) {
      if (this.isSendingPayment || !this.payerRule.show) return;
      if (pick?.declined) {
        if (!this.payerRule.canDecline) return;
        this.refundPick = { declined: true };
      } else {
        const address = payerIdentifier(pick?.address);
        if (!address) return;
        if (pick.entered) this.refundEntered = address;
        this.refundPick = { address };
      }
      this.refundProblem = null;
      this.refundAwaitingPick = false;
    },

    /**
     * Whether a failed payment was about the refund address, and if so,
     * mark the row: the address was refused (the slide waits for another),
     * or one is needed (from now on the row cannot be declined, and the
     * slide waits until the person picks one).
     * @returns {boolean} true when the row now says it
     */
    noteRefundRefusal(error, { shown, sent }) {
      const problem = refundRefusal(error, { sent, shown });
      if (!problem) return false;
      this.refundProblem = problem;
      if (problem === REFUND_PROBLEM.REFUSED) this.refundRefusedAddress = sent;
      else {
        this.refundRequiredByService = true;
        this.refundPick = null;
        this.refundAwaitingPick = true;
      }
      return true;
    },

    onSendSheetCancel() {
      if (this.paymentOnly && !this.paymentFlow.cancel(this.paymentIntent.id)) return;
      this.returnAfterPayment();
      this.clearSendSheet();
    },

    /**
     * PaymentConfirmSheet → confirm handler for the LNURL-Withdraw
     * (redeem) flow. The sheet has already validated the amount against
     * the withdraw source's range/fixed constraints, so we just bridge
     * it into `paymentAmount` (which executeWithdraw reads) and run the
     * existing pipeline. On failure we reset the slide and keep the
     * sheet open so the user can retry without re-entering anything.
     */
    async onWithdrawSheetConfirm({ amountSats }) {
      this.paymentAmount = String(amountSats);

      await this.executeWithdraw();

      // executeWithdraw transitions lnurlWithdrawStatus through stages.
      // 'confirmed' closes the sheet via handleWithdrawConfirmed.
      // 'error' lands here — let the user retry.
      // 'idle' after a cancelled PIN (nothing was sent) or a locked card.
      if (this.lnurlWithdrawStatus === 'error' || this.lnurlWithdrawStatus === 'idle') {
        this.$refs.withdrawSheetRef?.resetSlide();
      }
    },

    /** The sheet's top button while the PIN (or a locked card) fills it. */
    onWithdrawTakeoverCancel() {
      if (this.withdrawCardLocked) return this.onWithdrawSheetCancel();
      // Nothing is sent: the pending authorization settles as cancelled and
      // the sheet returns to the amount and the slide.
      this.$refs.withdrawAuthorization?.cancel();
    },

    onWithdrawSheetCancel() {
      this.cancelBrantaLookup();
      this.showWithdrawSheet = false;
      this.withdrawReading = null;
      this.withdrawCardLocked = false;
      this.resetWithdrawState();
      this.pendingPayment = null;
      this.paymentAmount = '';
    },

    /**
     * Send executors (Spark / Arkade / NWC / LNbits). Each takes the id of
     * the wallet that pays and connects THAT wallet on demand - the same
     * ensure*Connected path the active wallet always took - so paying from
     * another wallet never needs the active wallet to change. Without an id
     * they pay from the active wallet, as before "Pay with" existed.
     * `payerData` holds the LUD-18 details the person agreed to share (the
     * refund address), for a Lightning address or a link.
     */
    async sendSparkPayment(amount, comment, payout = null, walletId = null, payerData = null, payment = this.pendingPayment, hand = {}) {
      // This payment's own key, the same on every try of it (services/trackedSend).
      const idempotencyKey = hand.key || null;
      // What the sheet said about the fee, read before anything is awaited.
      const feeTerms = this.sparkInvoiceFeeTerms(amount);
      // Ensure Spark wallet is connected (auto-connects if session PIN available)
      const provider = await beforePaymentLeaves(this.walletStore.ensureSparkConnected(walletId));

      // Spark invoice — must go through fulfill; transfer() rejects invoice
      // strings. Checked before the plain-address branch because invoice
      // payments also carry the decoded receiver in `sparkAddress`.
      if (payment.sparkInvoice) {
        const invoice = payment.sparkInvoice;
        // Re-evaluate refusal conditions at pay time: the sheet may have
        // been open past the expiry, and sender pinning could only be
        // finally decided now that the wallet is connected.
        const dest = decodeSparkDestination(invoice);
        if (dest.kind === 'address' || (dest.amountSats != null && dest.amountSats !== amount)) {
          throw ownWordsError(this.$t('This payment code cannot be read.'));
        }
        const ownAddress = await beforePaymentLeaves(provider.getSparkAddress());
        const problem = sparkInvoiceProblem(dest, {
          ownIdentityPublicKey: identityPublicKeyFromSparkAddress(ownAddress),
        });
        if (problem) {
          throw ownWordsError(this.sparkInvoiceProblemMessage(problem));
        }
        return await provider.fulfillSparkInvoice(invoice, {
          // An encoded amount wins SDK-side; only free-amount invoices take
          // the amount from the sheet.
          amountSats: dest.amountSats > 0 ? null : amount,
          onPreparedRoute: route => this.brantaReview().assertPrepared(payment, route),
          idempotencyKey,
        });
      }

      // Spark address transfer (zero-fee)
      if (payment.sparkAddress) {
        return await provider.transferToSparkAddress(payment.sparkAddress, amount, { idempotencyKey });
      }

      // Lightning invoice
      if (payment.invoice) {
        // For zero-amount invoices, pass user-provided amount
        const isZeroAmountInvoice = !payment.amount || payment.amount === 0;

        return await provider.payInvoice({
          invoice: payment.invoice,
          preferSpark: true, // Auto-use Spark transfer if recipient has Spark address
          amountSats: isZeroAmountInvoice ? amount : null, // Only pass amount for zero-amount invoices
          // The quote the sheet showed (0, "Free", is a quote too), or the
          // limit it showed when the wallet had no quote to give.
          ...('quoteSats' in feeTerms ? { maxFee: feeTerms.quoteSats } : { feeLimitSats: feeTerms.limitSats }),
          onPreparedRoute: route => this.brantaReview().assertPrepared(payment, route),
          idempotencyKey,
        });
      }

      // Lightning address
      if (payment.lightningAddress) {
        return await provider.payLightningAddress(payment.lightningAddress, amount, comment || '', payout, { payerData, idempotencyKey });
      }

      // LNURL - decode and fetch invoice, then pay
      // Note: LNURL invoices already have amount encoded, so don't pass amountSats
      if (payment.lnurl) {
        const { pr, invoiceSats, successAction, verify, payLink, serviceMeta, payerData: shared } = await this.fetchLNURLInvoice(payment.lnurl, amount, payout, comment, payerData);
        const result = await provider.payInvoice({
          invoice: pr,
          preferSpark: true,
          // The limit the sheet showed: there was no invoice to quote.
          feeLimitSats: unquotedFeeLimitSats(amount),
          idempotencyKey,
          // amountSats intentionally omitted - LNURL invoice has amount encoded
        });
        return { ...result, invoiceSats, successAction, verify, payLink, serviceMeta, payerData: shared };
      }

      throw new Error('Unsupported payment type for Spark wallet');
    },

    /**
     * Arkade send executor. Routes by destination type, mirroring the LNbits
     * flow (Arkade pays Lightning via a resolved bolt11 invoice, not a native
     * address-pay) plus the instant ark1 fast path:
     *   - ark1 → ark1            : transferToArkadeAddress (near-zero fee)
     *   - BOLT11 invoice         : Boltz submarine swap (payInvoice)
     *   - Lightning address/LNURL: resolve to bolt11, then swap
     *   - on-chain bc1…          : Ramps offboard (collaborative exit)
     * LUD-21 currency payouts and LUD-09 successActions ride the invoice
     * fetch exactly like the LNbits path: the swap pays whatever bolt11 the
     * provider returned, and the metadata is threaded onto the result.
     */
    async sendArkadePayment(amount, comment, payout = null, walletId = null, payerData = null, payment = this.pendingPayment) {
      const maxFee = this.currentArkadeFeeQuote?.fee;
      const provider = await beforePaymentLeaves(this.walletStore.ensureArkadeConnected(walletId));

      // Native ark1 → ark1: instant, near-zero fee fast path.
      if (payment.arkadeAddress) {
        return await provider.transferToArkadeAddress({
          arkadeAddress: payment.arkadeAddress,
          amount,
        });
      }

      // BOLT11 invoice → Boltz submarine swap.
      if (payment.invoice) {
        return await provider.payInvoice({ invoice: payment.invoice });
      }

      // Lightning address → fetch a bolt11 for the amount, then swap.
      if (payment.lightningAddress) {
        const { pr, invoiceSats, successAction, verify, payerData: shared } = await this.fetchLightningAddressInvoice(
          payment.lightningAddress,
          amount,
          comment,
          payout,
          payerData
        );
        const result = await provider.payInvoice({ invoice: pr });
        return { ...result, invoiceSats, successAction, verify, payerData: shared };
      }

      // LNURL-pay → fetch the encoded-amount invoice, then swap.
      if (payment.lnurl) {
        const { pr, invoiceSats, successAction, verify, payLink, serviceMeta, payerData: shared } = await this.fetchLNURLInvoice(payment.lnurl, amount, payout, comment, payerData);
        const result = await provider.payInvoice({ invoice: pr });
        return { ...result, invoiceSats, successAction, verify, payLink, serviceMeta, payerData: shared };
      }

      // On-chain (bc1…): collaborative exit (offboard) via Ramps.
      if (payment.bitcoinAddress) {
        try {
          return await provider.offboardToBitcoin({
            bitcoinAddress: payment.bitcoinAddress,
            amount,
            maxFee,
          });
        } catch (error) {
          // A changed fee must be reviewed before another attempt to send.
          // A send whose outcome is unknown gets no other attempt, and its
          // word must not wait on a new quote.
          if (outcomeOfError(error) !== PAYMENT_OUTCOME.UNKNOWN) await this.updateFeeEstimate({ force: true });
          throw error;
        }
      }

      throw new Error('Unsupported payment type for Arkade wallet');
    },

    async sendNWCPayment(amount, comment, walletId = null, payerData = null, payment = this.pendingPayment, hand = {}) {
      // Over the wallet's one relay connection (store.nwcConnection, #395).
      const id = walletId || this.walletStore.activeWalletId;
      if (!this.getNwcUrl(id)) {
        throw new Error('No active NWC wallet found');
      }
      const nwc = await beforePaymentLeaves(this.walletStore.nwcConnection(id));
      const lightningService = new LightningPaymentService(nwc, {
        ...this.walletStore.nwcPayOptions(id),
        // The invoice about to be paid: what the payment is looked up by later.
        onInvoice: (invoice) => hand.noteInvoice?.(openSendFactsOf(invoice)),
      });
      return await lightningService.sendPayment(this.getNwcPaymentData(payment), amount, comment, { payerData });
    },

    /**
     * The pending payment in the shape LightningPaymentService.sendPayment
     * reads. A payment resolved for another kind of wallet (the default pick
     * was a Spark wallet, the user then chose an NWC wallet in "Pay with")
     * carries `lightningAddress` but no `address`, which the service needs to
     * re-resolve a Lightning address. A payment resolved for an NWC wallet
     * already has it and passes through untouched.
     */
    getNwcPaymentData(p = this.pendingPayment) {
      if (p?.type === 'lightning_address' && !p.address && p.lightningAddress) {
        return { ...p, address: p.lightningAddress };
      }
      return p;
    },

    async sendLNBitsPayment(amount, comment, payout = null, walletId = null, payerData = null, payment = this.pendingPayment, hand = {}) {
      // Route through ensureLNBitsConnected so a stale `isConnected` flag
      // (e.g. cleared by a prior 401) self-heals before the send rather than
      // failing with "wallet is not connected" until app restart.
      const provider = await beforePaymentLeaves(this.walletStore.ensureLNBitsConnected(walletId));

      // Lightning invoice payment
      if (payment.invoice) {
        return await provider.payInvoice({
          invoice: payment.invoice
        });
      }

      // Lightning address - fetch invoice first then pay
      if (payment.lightningAddress) {
        const { pr, invoiceSats, successAction, verify, payerData: shared } = await this.fetchLightningAddressInvoice(
          payment.lightningAddress,
          amount,
          comment,
          payout,
          payerData
        );
        // The invoice about to be paid: what the payment is looked up by later.
        hand.noteInvoice?.(openSendFactsOf(pr));
        const result = await provider.payInvoice({ invoice: pr });
        return { ...result, invoiceSats, successAction, verify, payerData: shared };
      }

      // LNURL - fetch invoice then pay
      if (payment.lnurl) {
        const { pr, invoiceSats, successAction, verify, payLink, serviceMeta, payerData: shared } = await this.fetchLNURLInvoice(payment.lnurl, amount, payout, comment, payerData);
        // The invoice about to be paid: what the payment is looked up by later.
        hand.noteInvoice?.(openSendFactsOf(pr));
        const result = await provider.payInvoice({ invoice: pr });
        return { ...result, invoiceSats, successAction, verify, payLink, serviceMeta, payerData: shared };
      }

      throw new Error('Unsupported payment type for LNbits wallet');
    },

    isLightningInvoice(input) { return isLightningInvoiceShared(input); },

    // Helper: Check if input is a Lightning address
    isLightningAddress(input) {
      return input.includes('@') && !input.startsWith('lnurl');
    },

    // Helper: Check if input is an LNURL
    isLNURL(input) {
      const lower = input.toLowerCase();
      return lower.startsWith('lnurl') || lower.startsWith('keyauth://');
    },

    // Helper: Get recipient address from pending payment
    getRecipientAddress(p = this.pendingPayment) {
      if (!p) return null;
      // A till code pays one sale: never an address to save, find a contact
      // by, or keep with the payment. The store's name is kept instead.
      if (p.source === SA_RETAIL_SOURCE) return null;
      // Lightning address
      if (p.lightningAddress) return p.lightningAddress;
      // Spark address
      if (p.sparkAddress) return p.sparkAddress;
      // Arkade address
      if (p.arkadeAddress) return p.arkadeAddress;
      // LNURL is not saveable as a stable address
      return null;
    },

    /**
     * What Pay again may pay for this send (utils/payAgain), or null: the
     * destination the user chose and the amount the recipient was sent.
     *
     * A unified code, a till code, a verified business and a Spark invoice each name one order, and
     * a Nostr profile's address can change, so none of them is repeated; a
     * code that only carries a Bitcoin address is that address. The
     * amount in the recipient's currency is kept only for a wallet that sends
     * it as such. `proof` is the ids this payment will show up under in the
     * wallet's history; without one nothing is recorded.
     */
    payAgainRecordFor({ result, amount, payLink, walletType, isNostrSend, payment = this.pendingPayment, payout = this.sendPayout }) {
      const p = payment;
      const orderCode = p?.bip21 && (!p.bitcoinAddress || namesOneOrder(p.bip21));
      // A verified business (Branta) is a merchant's checkout, and its seal
      // stays the only thing stamped on the payment.
      if (!p || orderCode || p.merchant || p.source === SA_RETAIL_SOURCE || p.sparkInvoice || isNostrSend || this.brantaReceipt(p)) return null;
      const destination = p.lightningAddress ? { address: p.lightningAddress, addressType: 'lightning' }
        : payLink ? { address: payLink, addressType: 'lnurl' }
          : p.sparkAddress ? { address: p.sparkAddress, addressType: 'spark' }
            : p.arkadeAddress ? { address: p.arkadeAddress, addressType: 'arkade' }
              : p.bitcoinAddress ? { address: p.bitcoinAddress, addressType: onchainAddressType(p.bitcoinAddress) }
                : null;
      if (!destination) return null;
      return {
        ...destination,
        amountSats: amount,
        payout: sendsPayoutAmount(walletType) ? payout : null,
        proof: [result?.id, result?.paymentHash, result?.payment_hash, result?.preimage],
      };
    },

    /**
     * Queue an on-chain send's Pay again record on its own: it carries no
     * address stamp to be matched by, so it waits for the payment listed
     * under `transactionId`, the id the send returned. Best effort.
     */
    queueOnChainPayAgain(record, transactionId, walletId) {
      if (!record || !transactionId) return;
      this.transactionMetadataStore.enqueuePendingContactLink({
        amountSats: record.amountSats,
        payAgain: record,
        // The id proves the payment, so it can name who was paid as well.
        contactId: this.addressBookStore.findContactByAddress(record.address)?.id || null,
        transactionId,
        walletId,
      }).catch((err) => console.warn('[wallet] could not queue Pay again:', err));
    },

    // Helper: Get recipient address type from pending payment
    getRecipientAddressType(p = this.pendingPayment) {
      if (!p) return 'lightning';
      if (p.sparkAddress) return 'spark';
      if (p.arkadeAddress) return 'arkade';
      return 'lightning';
    },

    /**
     * A machine destination never stands in for a person's name.
     */
    getRecipientDisplayLabel(existingContact, p = this.pendingPayment) {
      return [existingContact?.name, p?.merchant?.displayName, p?.lightningAddress]
        .find(value => value && !isRawPaymentIdentifier(value)) || '';
    },

    viewSentPayment() {
      const followup = this.sendFollowup;
      if (!followup || !this.isPaymentIdentityCurrent() || !this.getWalletById(followup.walletId)) return;
      const location = followupLocation(followup, this.sendSuccessPending);
      this.defaultWalletCandidate = null;
      this.onSendSuccessClosed();
      this.$router.push(location);
    },

    /**
     * Open the send-success modal. Centralises the state writes so
     * both call sites (free-amount pay flow + contact pay flow) drive
     * the modal through the same door.
     *
     * Fiat is computed best-effort — failure is silent and just hides
     * the fiat line; we never want a fiat-rate hiccup to block the
     * success confirmation.
     *
     * Label and mark adapt to the status: COMPLETED gets a definite
     * "Payment Sent" and the success check; PENDING is a payment still on
     * its way, said as that, with a neutral mark and where to follow it
     * (PaymentConfirmation `pending`). Save-Contact is only honoured for
     * COMPLETED — promoting a contact off a payment that may yet
     * fail would be misleading.
     */
    async openSendSuccess({ amount, recipient, status, followup = null, showSaveContact, successAction = null, verifyUrl = null, verifiedBusiness = null, feeSats = null }) {
      const isCompleted = status === 'completed';
      // Capture the wallet that actually paid, before the executor clears it.
      const payer = this.paymentOnly ? this.getSendingWallet() : null;
      // Offered only to someone who picked this wallet in the sheet: a payment
      // that went out from the automatic pick shows no interest in a default.
      this.defaultWalletCandidate = this.paymentOnly && isCompleted && !this.paymentIntent?.walletId && this.sendingWalletPicked
        && this.paymentPreferences.shouldPrompt && this.walletStore.wallets.length > 1 && this.isPaymentIdentityCurrent()
        && payer ? { id: payer.id, name: payer.name || this.$t('Wallet'), type: payer.type || 'nwc' } : null;
      // Money left: felt once the payment completed, never while it routes.
      if (isCompleted) haptics.success();

      // LUD-21 fiat-delivery poll. Owned here (one place) so every success
      // screen — main send AND contact-pay — starts fresh: the token bump +
      // abort below invalidate any poll still running from a previous send,
      // which is what prevents a prior payment's "Delivered · …" status leaking
      // onto this screen. Seeded only for a completed send with a validated,
      // payout-provider verify URL; otherwise cleared.
      this._stopDeliveryPoll();
      if (isCompleted && verifyUrl) {
        const token = this._deliveryToken;
        const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        this._deliveryAbort = controller;
        this.sendDeliveryStatus = { settled: false, delivered: false, done: false };
        pollVerify(verifyUrl, (s) => {
          if (this._deliveryToken === token) this.sendDeliveryStatus = { ...s, done: false };
        }, { signal: controller?.signal, fetchImpl: lnurlFetch }).then((final) => {
          // `done` marks the poll terminal, so the UI can distinguish "still
          // confirming" from "settled but not yet delivered" (M-Pesa lag).
          if (this._deliveryToken === token) {
            this.sendDeliveryStatus = { ...(final || { settled: false, delivered: false }), done: true };
          }
        });
      }

      this.sendSuccessAmount = Number(amount) || 0;
      // Only what the wallet itself reported for a paid payment, as a whole figure.
      this.sendSuccessFeeSats = isCompleted && Number.isSafeInteger(feeSats) && feeSats > 0 ? feeSats : null;
      this.sendSuccessRecipient = isRawPaymentIdentifier(recipient) ? '' : recipient || '';
      this.sendFollowup = followup;
      this.sendSuccessWallet = followup ? this.getWalletById(followup.walletId)?.name || this.$t('Wallet') : '';
      this.sendSuccessVerified = verifiedBusiness
        ? { ...verifiedBusiness, name: verifiedBusiness.name || recipient || '' }
        : null;
      this.sendSuccessLabel = isCompleted
        ? this.$t('Payment sent')
        : this.$t('Payment on its way');
      this.sendSuccessPending = !isCompleted;
      this.sendSuccessShowSaveContact = !!showSaveContact && isCompleted && this.isPaymentIdentityCurrent();
      // LUD-09 message from the recipient. Only surfaced once the payment has
      // completed — a still-pending send has no settled message to trust yet.
      this.sendSuccessAction = isCompleted ? (successAction || null) : null;
      this.sendSuccessFiat = '';

      // Show the success surface immediately — fiat is decorative and must
      // never gate the confirmation; it fills in reactively below.
      this.showSendSuccess = true;

      // Best-effort fiat conversion. Mirrors the withdraw-success
      // pattern (~Wallet.vue:3085) — same try/catch shape so a stale
      // rate cache can never block the confirmation surface.
      if (this.sendSuccessAmount > 0) {
        try {
          const currency = this.walletStore.preferredFiatCurrency || 'USD';
          const fiat = await fiatRatesService.convertSatsToFiat(
            this.sendSuccessAmount,
            currency,
          );
          if (fiat !== null) {
            this.sendSuccessFiat = approximately(formatFiatAmount(fiat, currency));
          }
        } catch (err) {
          // Fiat is decorative here; never let it block the modal.
          console.warn('[wallet] send-success fiat lookup failed:', err);
        }
      }
    },

    /**
     * User dismissed the send-success modal via Done / Close Now /
     * auto-close countdown. Clean up state. If the Save-Contact button
     * was offered but ignored, that's an explicit opt-out — we drop
     * the pre-staged save payload so the next send starts clean.
     */
    onSendSuccessClosed() {
      this.showSendSuccess = false;
      if (!this.prepareDefaultWalletPrompt()) this.returnAfterPayment();
      // Stop any in-flight delivery poll (abort the request + ignore late
      // results) and clear the status so the next send starts clean.
      this._stopDeliveryPoll();
      this.sendSuccessAmount = 0;
      this.sendSuccessFeeSats = null;
      this.sendSuccessFiat = '';
      this.sendSuccessRecipient = '';
      this.sendFollowup = null;
      this.sendSuccessWallet = '';
      this.sendSuccessVerified = null;
      this.sendSuccessLabel = '';
      this.sendSuccessPending = false;
      this.sendSuccessShowSaveContact = false;
      this.sendSuccessAction = null;
      // Reset any save payload that was pre-staged for the modal's
      // Save button. Users who wanted to save would have tapped it
      // already (see onSendSaveContactClicked).
      this.saveContactData = emptySaveContactData();
    },

    /**
     * User tapped "Save to Contacts" in the success modal. The modal
     * has already dismissed itself; we just open the existing save
     * dialog onto the freshly-cleared stack. `saveContactData` was
     * pre-populated during the pay() success block so the form has
     * the address + amount it needs.
     */
    onSendSaveContactClicked() {
      if (!this.isPaymentIdentityCurrent()) {
        this.showSendSuccess = false;
        this.returnAfterPayment();
        return;
      }
      this.showSendSuccess = false;
      this.sendSuccessShowSaveContact = false;
      // This path closes the success screen without firing onSendSuccessClosed,
      // so stop the delivery poll here too — otherwise it keeps running and its
      // status would leak onto the NEXT success screen (e.g. a later contact-pay).
      this._stopDeliveryPoll();
      // Reuse the existing save-contact dialog — same form, same
      // validation, same save handler.
      this.showSaveContactDialog = true;
    },

    /**
     * Stop any in-flight LUD-21 delivery poll: bump the token so late results
     * are ignored, abort the outstanding request, and clear the status. Safe to
     * call repeatedly. openSendSuccess calls this before (re)seeding a poll.
     */
    _stopDeliveryPoll() {
      this._deliveryToken = (this._deliveryToken || 0) + 1;
      if (this._deliveryAbort) {
        try { this._deliveryAbort.abort(); } catch { /* ignore */ }
        this._deliveryAbort = null;
      }
      this.sendDeliveryStatus = null;
    },

    // Save recipient as contact
    async saveRecipientAsContact() {
      if (!this.isPaymentIdentityCurrent()) {
        this.showSaveContactDialog = false;
        this.returnAfterPayment();
        return;
      }
      try {
        if (!this.saveContactData.name?.trim()) {
          this.$q.notify({
            type: 'warning',
            message: this.$t('Please enter a name'),

          });
          return;
        }

        const data = this.saveContactData;
        const identity = data.nostrIdentity;
        let newContact;
        if (identity?.pubkey && identity?.npub && identity?.profileEvent) {
          // This is the same verified kind:0 the payment confirmation used.
          // Persist it as a Nostr contact and explicitly bind the destination
          // that just succeeded, rather than flattening it into a manual row.
          newContact = await this.addressBookStore.addNostrContact({
            pubkey: identity.pubkey,
            npub: identity.npub,
            event: identity.profileEvent,
            relayHints: identity.relayHints || [],
            paymentAddress: data.address,
            paymentAddressType: data.addressType,
            notes: data.notes?.trim() || '',
          });

          const chosenName = data.name.trim();
          if (chosenName !== newContact.name) {
            newContact = await this.addressBookStore.updateEntry(newContact.id, {
              name: chosenName,
            });
          }
        } else {
          newContact = await this.addressBookStore.addEntry({
            name: data.name.trim(),
            address: data.address,
            addressType: data.addressType,
            notes: data.notes?.trim() || '',
            // LUD-11 service metadata, when the payment came from one.
            service: data.service || null,
          });
        }

        // Queue the contact link for the outgoing tx that just landed
        // (or is about to land). The pending-link consumer matches by
        // address + amount + recent timestamp on the next tx-list
        // refresh, so we don't need to know the provider-assigned id.
        // An on-chain send is matched by its id alone: by amount and time it
        // could take an unrelated payment.
        const linkable = !isPaidOnchain(data.addressType) || !!data.transactionId;
        if (newContact?.id && linkable) {
          try {
            await this.transactionMetadataStore.enqueuePendingContactLink({
              contactId: newContact.id,
              recipientAddress: data.address,
              amountSats: data.amountSats,
              // The wallet that sent the payment this dialog follows (carried
              // from the send: "Pay with" may have used a wallet other than the
              // active one). Without it - a dialog staged some other way - the
              // active wallet, which was the only possibility before.
              walletId: data.walletId || this.activeWallet?.id || null,
              ...(data.transactionId ? { transactionId: data.transactionId } : {}),
            });
          } catch (err) {
            console.warn('[wallet] could not queue contact link for new contact:', err);
          }
        }
        // The dialog only follows a payment that went through: they were just paid.
        this.recordContactPayment(newContact?.id);

        this.showSaveContactDialog = false;
        this.saveContactData = emptySaveContactData();
        this.$q.notify({
          type: 'positive',
          message: this.$t('Contact saved'),

        });
      } catch (error) {
        console.error('Error saving contact:', error);
        this.$q.notify({
          type: 'negative',
          message: this.$t('Failed to save contact'),
          caption: this.$t('Please try again'),

        });
      }
    },

    // Close save contact dialog
    closeSaveContactDialog() {
      this.showSaveContactDialog = false;
      this.saveContactData = emptySaveContactData();
    },

    /**
     * The invoice for an LNURL-pay link, asked for and checked by
     * utils/lnurlPay.js: a refusal keeps the service's reason, and the
     * invoice must be for the amount confirmed. Comes with any LUD-09
     * successAction and LUD-21 `verify` URL, both checked against the
     * callback.
     *
     * LUD-11: a service that answers `disposable: false` is telling us this
     * LNURL is reusable. That is the one case where the QR itself is worth
     * keeping — a raw LNURL has no address form, so without it paying the
     * same merchant again means finding the code again. `payLink` is null
     * for every ordinary (single-use) link.
     */
    async fetchLNURLInvoice(lnurl, amountSats, payout = null, comment = '', payerData = null) {
      assertPaymentInput(lnurl);
      const url = lnurlToUrl(lnurl);
      if (!url) throw new Error('Invalid LNURL');
      const payRequest = await fetchPayRequest(url);
      const { pr, amountSats: invoiceSats, successAction, verify, storeable, payerData: shared } = await requestPayInvoice(payRequest, { amountSats, payout, comment, payerData });
      return {
        pr,
        invoiceSats,
        successAction,
        verify,
        // The LUD-18 details that went with it (null: none).
        payerData: shared,
        payLink: storeable ? lnurl : null,
        // What the service says about itself (LUD-06 metadata), kept only
        // for a storeable link: that is the one that becomes a payee.
        serviceMeta: storeable ? parsePayRequestMetadata(payRequest.metadata) : null,
      };
    },

    /**
     * Translate a transport-level LNURL fetch failure into a reason the
     * send field / error dialog can show. Timeouts and network failures
     * (browser fetch strings and the native HTTP plugin's platform
     * messages alike, via the shared classifier) map to existing
     * translated copy, and so does anything else: a library's own text is
     * never shown as the reason.
     */
    describeLnurlTransportError(error) {
      const kind = error?.name === 'AbortError'
        ? 'timeout'
        : classifyTransportFailure(error?.message);
      if (kind === 'timeout') {
        return this.$t('The server did not respond or the link is no longer valid');
      }
      if (kind === 'offline') {
        return this.$t("Couldn't reach the network. Please check your internet and try again.");
      }
      // Any other failure's own text is a library's, not a reason to show.
      return this.$t('The server did not respond or the link is no longer valid');
    },

    /**
     * Why an LNURL or Lightning address could not be read, for the Send
     * field or the error dialog: `{ reason, attribution }`. A refusal or an
     * answer utils/lnurlPay.js could not use goes through the payment error
     * copy, so a service's reason keeps its safety filter and is labelled as
     * theirs (`attribution`, e.g. "Reported by the recipient"), never shown
     * as if BuhoGO said it. Anything else is a transport failure (above).
     * @param {Error} error
     * @param {'payment'|'link'} context  whose words a refusal is: the
     *   recipient's for an address, the server's for a link
     */
    describeLnurlFailure(error, context) {
      const ours = Object.values(PAY_REQUEST_ERROR).includes(error?.code);
      if (!ours && !isCounterpartyError(error)) {
        return { reason: this.describeLnurlTransportError(error), attribution: null };
      }
      const built = buildPaymentError(error, { context, useBip177Format: this.walletStore.useBip177Format }, this.$t.bind(this));
      return { reason: built.reason, attribution: built.reasonAttribution };
    },

    /**
     * Fetch LNURL info from a Lightning address
     * Returns min/max amounts and whether it's a fixed amount, and
     * `answeredAs`: the spelling its service knew (utils/lnurlPay
     * fetchAddressPayRequest).
     * A server that answers but doesn't serve the address yields {} ("not
     * found"), with `httpStatus` when it said so in HTTP; a transport failure (timeout, DNS, CORS on web) yields
     * { error: true, reason } so the caller doesn't misreport a reachable
     * address as nonexistent. Bounded to 10s so a hung server can't leave
     * the Send sheet spinning forever.
     */
    async fetchLightningAddressInfo(address) {
      if (!lightningAddressUrl(address)) {
        return {};
      }

      // A payout provider that serves no Access-Control-Allow-Origin cannot be
      // reached from a browser at all. On device the request goes through the
      // native HTTP stack and CORS never applies, so this is only ever the web
      // build. Said here rather than after the attempt, because the browser
      // reports a blocked request as an indistinguishable "Failed to fetch"
      // and the user gets told to check an internet connection that is fine.
      const payoutService = matchLnAddressService(address);
      if (payoutService?.webUnsupported && !Capacitor.isNativePlatform()) {
        return {
          error: true,
          reason: this.$t('This payout service can only be reached from the BuhoGO app, not from a browser.'),
        };
      }

      try {
        const { payRequest: data, address: answeredAs } = await fetchAddressPayRequest(address, { timeoutMs: 10000 });
        const { minSendable, maxSendable } = data;
        const isFixedAmount = minSendable === maxSendable;

        return {
          answeredAs,
          minSendable,
          maxSendable,
          minSats: Math.ceil(minSendable / 1000),
          maxSats: Math.floor(maxSendable / 1000),
          isFixedAmount,
          fixedAmountSats: isFixedAmount ? Math.floor(minSendable / 1000) : null,
          commentAllowed: data.commentAllowed,
          callback: data.callback,
          metadata: data.metadata,
          description: data.metadata ? this.parseLnurlMetadata(data.metadata) : null,
          // LUD-21 currency extension (#207): the recipient's local payout
          // currency (e.g. TZS for ChapSmart), so the sender can denominate in
          // it. Absent on ordinary Lightning addresses. Kept verbatim.
          currency: data.currency || null,
          // LUD-18 terms and callback attribution travel with the same
          // validated pay request used to present limits before confirmation.
          payerData: data.payerData ?? null,
          callbackOnTillProvider: isMerchantProviderUrl(data.callback),
        };
      } catch (error) {
        // An HTTP error, or something other than a pay request: nothing to
        // pay at this address, so "not found" (the caller tries NIP-05).
        if (error?.code === PAY_REQUEST_ERROR.HTTP) {
          return Number.isInteger(error.status) ? { httpStatus: error.status } : {};
        }
        if (error?.code === PAY_REQUEST_ERROR.NOT_PAY_REQUEST) {
          return {};
        }
        // A refusal, terms that cannot be paid, or no answer at all (on the
        // phone a network failure carries the platform's own code): say which.
        console.warn('Failed to fetch Lightning address info:', error?.message);
        return {
          error: true,
          ...this.describeLnurlFailure(error, 'payment'),
          // The service's own words, for a till code's plain reason.
          serviceReason: isCounterpartyError(error) ? error.message : null,
        };
      }
    },

    /**
     * Try to interpret an inbound LNURL string as a LUD-04 (LNURL-auth)
     * challenge. If it parses as one, open the identity-auth dialog and
     * return true so the caller short-circuits the regular pay/withdraw
     * flow. If the input is a different LNURL variant, return false and
     * let the caller proceed.
     *
     * We deliberately do not surface parsing errors as user-facing
     * notifications — a malformed `keyauth://` URL still has a chance of
     * being something else, and the regular LNURL fetch path will return
     * its own descriptive error if it can't reach the server either.
     *
     * @param {string} lnurl
     * @returns {boolean} whether the input was consumed as LUD-04
     */
    openIdentityAuthFromLnurl(lnurl) {
      let challenge;
      try {
        challenge = parseLud04Input(lnurl);
      } catch (err) {
        // The URL was recognisably LUD-04 but used `http:` — surface
        // the global error dialog and consume the input so no downstream
        // handler retries it. Other parse failures (e.g. `tag=login`
        // missing) fall through with `return false` so payment LNURLs
        // can be handled by the payment path.
        if (err?.code === LUD04_ERROR.INSECURE_SCHEME) {
          // 'identity' context produces "Couldn't sign you in" as the
          // title — same surface as every other sign-in failure.
          this.walletStore.showPaymentError(err, {
            context: 'identity',
            route: 'LUD-04 scheme check',
            reason: this.$t('That link uses an insecure connection. Sign-in only works over HTTPS.'),
            t: this.$t.bind(this),
          });
          return true;
        }
        return false;
      }

      this.identityAuthChallenge = challenge;
      this.showIdentityAuthDialog = true;
      return true;
    },

    /**
     * Fetch LNURL endpoint info (min/max amounts, fixed amount detection)
     * Used by Spark and LNbits wallets to get paycode parameters before confirmation.
     * @param {string} lnurl - The LNURL string (bech32 encoded)
     * @returns {Promise<Object>} LNURL info with minSendable, maxSendable, isFixedAmount, etc.
     */
    async fetchLNURLInfo(lnurl) {
      try {
        const { url, data } = await fetchLnurlRequest(lnurl);

        if (data.tag === 'withdrawRequest') {
          return withdrawInfo(data, { sourceUrl: url });
        }

        if (data.tag === 'addressRequest') {
          return { error: true, reason: this.$t('This address request is incomplete or does not match the original link. Ask the service for a new one.') };
        }
        if (data.tag !== 'payRequest') {
          return {};
        }

        // The same checks the payment makes later, so a link that cannot be
        // paid says so now instead of after the slide.
        const payRequest = readPayRequest(data);
        const { minSendable, maxSendable } = payRequest;
        const isFixedAmount = minSendable === maxSendable;

        return {
          lnurlType: 'payRequest',
          minSendable,
          maxSendable,
          minSats: Math.ceil(minSendable / 1000),
          maxSats: Math.floor(maxSendable / 1000),
          isFixedAmount,
          fixedAmountSats: isFixedAmount ? Math.floor(minSendable / 1000) : null,
          commentAllowed: payRequest.commentAllowed,
          callback: payRequest.callback,
          metadata: payRequest.metadata,
          currency: payRequest.currency || null,
          description: data.metadata ? this.parseLnurlMetadata(data.metadata) : null,
          serviceMeta: parsePayRequestMetadata(data.metadata),
          // LUD-18: what the service asks to know about the payer, as sent.
          payerData: payRequest.payerData ?? null,
        };
      } catch (error) {
        console.warn('Failed to fetch LNURL info:', safeWithdrawError(error.message));
        // Surface the underlying failure so the send field / error dialog
        // shows what actually happened (timeout, offline, the service's
        // refusal) instead of a misleading or bare technical message.
        return { error: true, ...this.describeLnurlFailure(error, 'link') };
      }
    },

    /**
     * The invoice for a Lightning address, asked for and checked by
     * utils/lnurlPay.js (see fetchLNURLInvoice).
     * @param {string} address - Lightning address (user@domain)
     * @param {number} amountSats - Amount in satoshis
     * @param {string} [comment] - Optional comment
     * @param {{code: string, amount: number}|null} [payout] - LUD-21 amount in the recipient's currency
     * @param {{identifier?: string|null}|null} [payerData] - LUD-18 details the person agreed to share
     * @returns {Promise<{pr: string, invoiceSats: number, successAction: object|null, verify: string|null,
     *   payerData: object|null}>} `invoiceSats` is what the invoice asks for and
     *   `payerData` what went with it (see requestPayInvoice)
     */
    async fetchLightningAddressInvoice(address, amountSats, comment, payout = null, payerData = null) {
      if (!lightningAddressUrl(address)) {
        throw new Error('Invalid Lightning address');
      }
      const { payRequest } = await fetchAddressPayRequest(address);
      const { pr, amountSats: invoiceSats, successAction, verify, payerData: shared } = await requestPayInvoice(payRequest, { amountSats, payout, comment, payerData });
      return { pr, invoiceSats, successAction, verify, payerData: shared };
    },

    /**
     * Parse LNURL metadata to extract description
     */
    parseLnurlMetadata(metadata) {
      return parsePayRequestMetadata(metadata).description;
    },

    // Helper: Decode LNURL (bech32 LUD-01 or URL scheme LUD-17) to URL
    decodeLNURL(lnurl) {
      const clean = stripWrapperScheme(lnurl);

      // Plain https:// or http:// URL (e.g. Bolt Card NFC URL — already decoded)
      if (/^https?:\/\//i.test(clean)) return clean;

      // LUD-17: lnurlp://, lnurlw://, lnurlc://, keyauth://
      const lud17Url = resolveLUD17URL(clean);
      if (lud17Url) return lud17Url;

      // LUD-01: bech32-encoded LNURL
      const input = clean.toLowerCase();
      const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      const hrpEnd = input.lastIndexOf('1');
      if (hrpEnd < 1) throw new Error('Invalid LNURL');

      const data = input.slice(hrpEnd + 1);
      const values = [];

      for (const char of data) {
        const index = CHARSET.indexOf(char);
        if (index === -1) throw new Error('Invalid LNURL character');
        values.push(index);
      }

      // Remove checksum (last 6 chars)
      const dataValues = values.slice(0, -6);

      // Convert 5-bit to 8-bit
      let bits = 0;
      let value = 0;
      const bytes = [];

      for (const v of dataValues) {
        value = (value << 5) | v;
        bits += 5;
        while (bits >= 8) {
          bits -= 8;
          bytes.push((value >> bits) & 0xff);
        }
      }

      return new TextDecoder().decode(new Uint8Array(bytes));
    },

    async updateSecondaryValue() {
      const walletId = this.walletStore.activeWalletId;
      const balance = this.activeCanonicalBalance;
      const value = balance == null ? '--' : await this.getSecondaryValue(balance);
      if (walletId === this.walletStore.activeWalletId && balance === this.activeCanonicalBalance) this.secondaryValue = value;
    },

    async updateFeeEstimate(options) {
      // Implicit amount/metadata watchers must not replace the fee the
      // person just approved while the provider is submitting the payment.
      // A rejected Arkade fee explicitly requests a new quote for review.
      if (this.isSendingPayment && options?.force !== true) return;
      // Reset fee state. Bumping the run number also orphans any estimate
      // still in flight for the previous payment or paying wallet: the last
      // call wins.
      this._feeEstimateRun = (this._feeEstimateRun || 0) + 1;
      this.estimatedFee = null;
      this.estimatedFeeIsGuess = false;
      this.serverFeeLimitSats = null;
      this.isEstimatingFee = false;
      this.connectionNotice = '';
      this.arkadeFeeQuote = null;

      if (!this.pendingPayment) {
        return;
      }

      // The wallet that pays decides who can estimate: the active wallet,
      // unless "Pay with" chose another.
      const walletType = this.getSendingWalletType();
      // A wallet that cannot pay this is not asked what it would cost.
      if (!canWalletPay(walletType, this.pendingDestinationType)) return;

      if (walletType === 'arkade' && this.pendingPayment.bitcoinAddress) {
        const run = this._feeEstimateRun;
        const walletId = this.getSendingWallet()?.id;
        const address = this.pendingPayment.bitcoinAddress;
        const amount = this.payingAmountSats;
        if (!amount) return;
        this.isEstimatingFee = true;
        try {
          const provider = await this.walletStore.ensureArkadeConnected(walletId);
          const quote = await provider.getBitcoinSendFeeEstimate({ bitcoinAddress: address, amount });
          if (run !== this._feeEstimateRun) return;
          this.estimatedFee = quote.fee;
          this.arkadeFeeQuote = { ...quote, walletId, address };
        } catch (error) {
          if (run === this._feeEstimateRun) {
            // A reason BuhoGO has words for, else plainly that the fee could
            // not be read: a wallet's raw text is never the line on the sheet.
            const built = buildPaymentError(error, { context: 'send', amountSats: amount }, this.$t.bind(this));
            this.connectionNotice = built.reasonSource === 'curated' ? built.reason : this.$t("Couldn't get fee quote");
          }
        } finally {
          if (run === this._feeEstimateRun) this.isEstimatingFee = false;
        }
        return;
      }

      // === SPARK WALLET: Use SDK fee estimation ===
      if (walletType === 'spark') {
        await this.updateSparkFeeEstimate();
        return;
      }

      // A wallet whose server holds each payment to a limit of its own
      // (LNbits) quotes nothing, but states that limit for an invoice.
      if (feeLimitHolder(walletType) === FEE_LIMIT_HOLDER.SERVER) {
        await this.updateServerFeeLimit();
        return;
      }

      // Any other wallet (NWC) can say nothing about the fee beforehand,
      // and nothing holds it to a limit: the fields stay empty.
    },

    /**
     * The limit the paying wallet's server holds the invoice on the sheet
     * to, read from that server. Only an invoice has one: a payment address
     * or a link gets its invoice after the confirm, when nothing can be
     * shown any more. Where the server states none (an invoice without an
     * amount, an older server, no answer) the review says, as before, that
     * the fee is calculated when sending.
     */
    async updateServerFeeLimit() {
      const invoice = this.pendingPayment.invoice;
      const walletId = this.getSendingWallet()?.id;
      if (!invoice || !walletId || !(this.getFixedPaymentSats() > 0)) return;
      const run = this._feeEstimateRun;
      this.isEstimatingFee = true;
      try {
        // The figure is optional, so connecting and asking share one short
        // wait. Without an answer the sheet says that the fee is calculated
        // when sending, which is true, and the person can go on.
        const ask = async () => (await this.walletStore.ensureWalletConnectedForTransfer(walletId)).getFeeReserveSats(invoice);
        const limitSats = await beforePaymentLeaves(ask(), PAYMENT_LOOKUP_WAIT_MS);
        if (run === this._feeEstimateRun) this.serverFeeLimitSats = limitSats;
      } catch {
        // The wallet could not be reached: no figure, and the send says why.
      } finally {
        if (run === this._feeEstimateRun) this.isEstimatingFee = false;
      }
    },

    /**
     * Spark-specific fee estimation using SDK
     * Only shows fees when SDK can provide actual estimate
     */
    async updateSparkFeeEstimate() {
      const payment = this.pendingPayment;
      const nativeRequest = payment.sparkInvoice || payment.sparkAddress;
      const invoice = payment.invoice;
      if (!nativeRequest && !invoice) return;
      const amount = this.payingAmountSats;
      // Amountless requests cannot have an accurate prepare before an amount.
      if (!(amount > 0)) return;
      const run = this._feeEstimateRun;
      const walletId = this.getSendingWallet()?.id || null;
      this.isEstimatingFee = true;
      try {
        // A typed amount changes with every key: quote the one the person
        // stops on, not each digit on the way. A fixed amount is quoted at once.
        if (!(this.getFixedPaymentSats() > 0)) {
          await new Promise((resolve) => setTimeout(resolve, TYPED_AMOUNT_QUOTE_DELAY_MS));
          if (run !== this._feeEstimateRun) return;
        }
        const provider = await beforePaymentLeaves(this.walletStore.ensureSparkConnected(walletId));
        if (run !== this._feeEstimateRun) return;
        const estimate = nativeRequest
          ? await provider.getSparkSendFeeEstimate(nativeRequest, amount)
          : await provider.getLightningSendFeeEstimate(invoice, amount);
        if (run !== this._feeEstimateRun) return;
        const fee = estimate?.estimatedFeeSats;
        this.estimatedFee = typeof fee === 'number' && Number.isFinite(fee) && fee >= 0 ? fee : null;
        this.estimatedFeeIsGuess = estimate?.isEstimated === true;
        if (this.bitcoinPrefsStore?.brantaVerificationEnabled) {
          const route = estimate?.isEstimated ? null : estimate?.preparedRoute;
          this.brantaReview().prepared(payment, { walletId, amount, request: nativeRequest || invoice, target: route });
        }
      } catch (error) {
        if (run !== this._feeEstimateRun) return;
        this.estimatedFee = null;
        const raw = error?.message || String(error);
        if (classifyTransportFailure(raw) === 'offline') {
          const kind = await diagnoseConnection();
          if (run === this._feeEstimateRun) this.connectionNotice = unreachableReason(kind, raw, this.$t.bind(this));
        }
      } finally {
        if (run === this._feeEstimateRun) this.isEstimatingFee = false;
      }
    },

    /**
     * What a Spark wallet holds the fee of an invoice payment to, the same
     * for the sheet and for the send: the wallet's own quote when it gave
     * one, else the limit of an unquoted payment (unquotedFeeLimitSats). A
     * fee the wallet only guessed is neither.
     * @returns {{ quoteSats: number }|{ limitSats: number }}
     */
    sparkInvoiceFeeTerms(amountSats) {
      const quoted = !this.estimatedFeeIsGuess && Number.isFinite(this.estimatedFee) && this.estimatedFee >= 0;
      return quoted ? { quoteSats: this.estimatedFee } : { limitSats: unquotedFeeLimitSats(amountSats) };
    },

    getPaymentAmountForFee() {
      if (!this.pendingPayment) return 0;
      if (this.paymentAmount && parseInt(this.paymentAmount) > 0) {
        return parseInt(this.paymentAmount);
      }
      return this.getFixedPaymentSats();
    },

  }
};
</script>

<style scoped>
.payment-controller {
  position: fixed;
  width: 0;
  height: 0;
  min-height: 0 !important;
  padding: 0 !important;
}
/* Base Page Styles */
.wallet-page-dark {
  background: #171717;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  overflow-x: hidden;
  max-width: 100vw;
}

.wallet-page-light {
  /* Single source of truth lives in app.css → body.body--light → --bg-primary */
  background: var(--bg-primary);
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  overflow-x: hidden;
  max-width: 100vw;
}

/* Top app bar. Quasar's default q-toolbar is 50px min-height with its own
   vertical padding, which stacks on top of the --safe-top status-bar inset and
   reads as an oversized gap. Trim it so the logo/icons sit just below the inset
   — the inset itself stays (it's the required status-bar clearance). */
.wallet-page-dark :deep(.q-toolbar),
.wallet-page-light :deep(.q-toolbar) {
  min-height: 44px;
  padding-top: 0;
  padding-bottom: 0;
}

/* Header */
.wallet-toolbar { flex-wrap: wrap; }

/* Keep the persistent key reachable while the existing reminder is visible. */
:deep(.backup-banner-wrapper) { position: relative; flex-shrink: 0; }

/* Optional device/deposit badges get their own line on compact screens. */
@media (max-width: 480px) {
  .wallet-toolbar-status { order: 1; }
  .wallet-toolbar::after { content: ''; flex-basis: 100%; order: 0; }
}

.app-logo-button {
  all: unset;
  position: relative;
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  cursor: pointer;
  overflow: visible;
  -webkit-tap-highlight-color: transparent;
}

.app-logo--launching {
  /* The launch mark is on its way here; it lands, then this one shows. */
  visibility: hidden;
}

/* The home screen rises in beneath the travelling launch mark. */
.main-content--arriving {
  animation: home-arrive 0.5s cubic-bezier(0.2, 0.9, 0.25, 1) both;
}
@keyframes home-arrive {
  from { opacity: 0; transform: translateY(14px); }
}
@media (prefers-reduced-motion: reduce) {
  .main-content--arriving { animation: none; }
}

.app-logo-button:focus-visible {
  outline: 2px solid var(--brand-accent);
  outline-offset: 2px;
}

.app-logo-button:active {
  background: var(--brand-accent-soft);
}

.app-logo-update-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 11px;
  height: 11px;
  border: 2px solid var(--bg-primary);
  border-radius: 50%;
  background: var(--brand-accent);
  box-sizing: border-box;
}

.update-dot-enter-active { transition: opacity .18s ease, transform .22s cubic-bezier(.2, .8, .2, 1); }
.update-dot-enter-from { opacity: 0; transform: scale(.55); }

.wallet-header {
  padding: 1rem;
  flex-shrink: 0;
}

.header-content {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.logo-container {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.logo-svg {
  filter: drop-shadow(0 2px 4px rgba(5, 149, 115, 0.15));
}

.title {
  font-size: 1.25rem;
  font-weight: 700;
  background: linear-gradient(135deg, #059573, #10b981, #34d399, #06b6d4, #0891b2, #0284c7);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
  -moz-background-clip: text;
  background-size: 400% 400%;
  animation: gradientShift 6s ease-in-out infinite;
}

.title-dark {
  background: linear-gradient(135deg, #059573, #10b981, #34d399, #06b6d4, #0891b2, #0284c7);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.title-light {
  background: linear-gradient(135deg, #059573, #10b981, #34d399, #06b6d4, #0891b2, #0284c7);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

@media (prefers-reduced-motion: reduce) {
  .update-dot-enter-active { transition: none; }
}

@keyframes gradientShift {
  0% {
    background-position: 0% 0%;
  }
  25% {
    background-position: 100% 0%;
  }
  50% {
    background-position: 100% 100%;
  }
  75% {
    background-position: 0% 100%;
  }
  100% {
    background-position: 0% 0%;
  }
}

/* Toolbar icons: Tabler ships them at stroke-width 2, which reads as chunky
   once the glyph is scaled up. A CSS stroke-width overrides the SVG's own
   attribute, so the icons stay large but keep a fine, crisp line. */
.header-icon {
  stroke-width: 1.6;
}

.modern-menu-btn-dark,
.modern-menu-btn-light {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.15s ease, transform 0.1s ease;
  position: relative;
}

.profile-money-pill {
  position: absolute;
  top: 2px;
  right: 1px;
  min-width: 20px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  background: #10b981;
  color: #07140f;
  border: 2px solid var(--bg-primary);
  font: 800 9px/1 'Manrope', sans-serif;
  letter-spacing: -0.02em;
  pointer-events: none;
}

.modern-menu-btn-dark {
  color: #F6F6F6;
}

.modern-menu-btn-dark:hover {
  background: #2A342A;
}

.modern-menu-btn-light {
  color: var(--text-primary);
}

.modern-menu-btn-light:hover {
  background: var(--bg-input);
}

/* Main Content */
.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: 1rem 1rem 6rem 1rem;
  overflow: hidden;
  max-width: 100vw;
}

/* Room for the "waiting for you" line above Receive and Send. */
.main-content--waiting {
  padding-bottom: 9rem;
}

/* Wallet Chip (q-chip) */
/* ===== Spark Tab Bar ===== */

.wallet-chip {
  position: relative;
  margin-bottom: 1rem;
  font-size: 12px;
  font-weight: 600;
  font-family: 'Manrope', sans-serif;
  letter-spacing: -0.01em;
  transition: all 0.2s ease;
}

/* The chip reads small; its tap target is the full 44pt. */
.wallet-chip::after {
  content: '';
  position: absolute;
  inset: -10px -6px;
}

.wallet-chip-disclosure {
  margin-left: 4px;
  opacity: 0.7;
}

.wallet-chip-dark {
  background: rgba(38, 38, 38, 0.6) !important;
  border-color: rgba(21, 222, 114, 0.3) !important;
  color: #a1a1a1 !important;
}

.wallet-chip-light {
  background: rgba(255, 255, 255, 0.6) !important;
  border-color: rgba(5, 149, 115, 0.35) !important;
  color: #6b6b6b !important;
}

.wallet-chip-icon {
  opacity: 0.7;
  margin-right: 4px;
}

/* Balance Section */
.balance-section {
  text-align: center;
  margin-bottom: 2rem;
  width: 100%;
  max-width: 400px;
}

.balance-label {
  font-size: 14px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.7);
  margin-bottom: 12px;
}

.sats-arrow-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: rgba(21, 222, 114, 0.2);
  margin-right: 6px;
  font-size: 14px;
  vertical-align: middle;
}

.balance-container {
  cursor: pointer;
  transition: all 0.2s;
  border-radius: 16px;
  padding: 1rem;
}

.balance-amount {
  margin-bottom: 1rem;
}

.amount-display {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 0.75rem;
}

.amount-number {
  font-size: 2.5rem;
  font-weight: 800;
  line-height: 1;
  font-family: 'Manrope', sans-serif;
  transition: opacity 0.3s ease;
}

.amount-number-dark {
  color: #FFF;
}

.amount-number-light {
  color: var(--text-primary);
}


.amount-unit {
  font-size: 1.5rem;
  font-weight: 600;
}

.amount-unit-dark {
  color: rgba(255, 255, 255, 0.8);
}

.amount-unit-light {
  color: var(--text-secondary);
}

.currency-icon-left {
  display: flex;
  align-items: center;
  margin-right: 0.75rem;
}

.currency-icon-right {
  display: flex;
  align-items: center;
  margin-left: 0.5rem;
}

.balance-icon {
  width: 32px;
  height: 32px;
  object-fit: contain;
}

.balance-icon-dark {
  filter: brightness(0) invert(1);
}

.balance-icon-light {
  filter: brightness(0);
}

.balance-secondary {
  font-size: 1rem;
  font-weight: 500;
}

/* Quiet, factual line under the balance: funds that exist but cannot be
   spent yet. Muted on purpose, it explains rather than alarms. */
.balance-unspendable {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin-top: 6px;
  font-size: 0.78rem;
  font-weight: 500;
  opacity: 0.72;
}

.balance-secondary-dark {
  color: #15DE72;
}

.balance-secondary-light {
  /* Fiat is a secondary readout — the primary balance below should
     carry the room. Warm muted grey sits quiet on cream, leaving
     the brand-green reserved for semantic "incoming" states in
     the tx list. */
  color: var(--text-muted);
}

.secondary-amount-display {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

.secondary-value {
  display: inline;
}

.secondary-icon-left {
  display: inline-flex;
  align-items: center;
  margin-right: 0.4rem;
}

.secondary-icon-right {
  display: inline-flex;
  align-items: center;
  margin-left: 0.4rem;
}

.secondary-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
}


/* Balance Transitions */
.balance-fade-enter-active,
.balance-fade-leave-active,
.secondary-fade-enter-active,
.secondary-fade-leave-active {
  transition: all 0.2s ease;
}

.balance-fade-enter-from,
.balance-fade-leave-to {
  opacity: 0;
  transform: translateY(-10px) scale(0.95);
}

.secondary-fade-enter-from,
.secondary-fade-leave-to {
  opacity: 0;
  transform: translateY(10px);
}

/* Bottom Actions
   Uses var(--safe-bottom) so the Android boot patch in
   src/boot/safe-area.js applies (env() returns 0 on Android
   WebView with a gesture bar). Floor raised to 2.25rem so the
   CTAs clear the notchless-phone edge with visual breathing room. */
.bottom-actions {
  padding: 1rem 1.5rem;
  padding-bottom: max(2.25rem, var(--safe-bottom, 2.25rem));
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 50;
  max-width: 100vw;
  box-sizing: border-box;
}

.action-buttons {
  display: flex;
  gap: 1rem;
  max-width: 400px;
  margin: 0 auto;
}

/* Twin tinted-fill buttons. Send and Receive are equal, co-primary
   actions — no outlined-vs-filled hierarchy. Each carries a soft
   wash of its brand colour with full-saturation label and icon; the
   background is atmosphere, the foreground is meaning. Sharper 18px
   radius matches the app's card language and drops the pill that
   fought the rest of the wallet UI. */
.action-btn {
  flex: 1;
  height: 56px;
  min-height: 56px;
  min-width: 120px;
  border-radius: 18px;
  padding: 0 20px;
  position: relative;
  overflow: hidden;
  transition:
    transform 0.18s cubic-bezier(0.4, 0, 0.2, 1),
    filter 0.18s ease,
    background-color 0.18s ease,
    border-color 0.18s ease;
}

/* Identical layout on both: icon + label in a single row, centered.
   Neutralises Quasar's internal content padding which otherwise
   offsets one button against the other. */
.action-btn :deep(.q-btn__content) {
  padding: 0;
  flex-direction: row;
  column-gap: 10px;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
}

/* Micro top-edge sheen — a barely-there light source. Adds form
   without introducing a new colour or animation surface. */
.action-btn::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.05) 0%,
    rgba(255, 255, 255, 0) 40%
  );
  pointer-events: none;
}

.action-btn:hover {
  filter: brightness(1.08);
}

.action-btn:active {
  transform: scale(0.97);
  transition-duration: 0.08s;
  filter: brightness(0.92);
}

/* Receive — green tinted fill. Uses the same #15DE72 accent as the
   ReceiveModal so the button and the modal it opens feel like one
   continuous surface. */
.action-btn-receive {
  background: rgba(21, 222, 114, 0.14);
  color: #15DE72;
  border: 1px solid rgba(21, 222, 114, 0.22);
}

/* LUD-14: the only home-screen trace of a saved voucher. Sits on the
   icon's top-right corner; the button already positions its content. */
.action-btn-receive :deep(.q-btn__content) {
  position: relative;
}


/* Send — blue tinted fill. #3B82F6 chosen over #2563EB for the
   icon/label because it has stronger contrast on the tinted wash
   in dark mode. The shade still belongs to the brand-blue family. */
.action-btn-send {
  background: rgba(59, 130, 246, 0.14);
  color: #3B82F6;
  border: 1px solid rgba(59, 130, 246, 0.22);
}

/* Light mode: drop the green/blue tint story entirely. On cream
   the twin tinted washes read as two competing brand colors; the
   audit flagged this as the single loudest inconsistency. Both
   buttons now share one neutral "primary action" look — dark pill
   on cream — so Send and Receive feel like peer actions with equal
   visual weight. Dark mode keeps the tinted-fill language because
   coloured accents on black are the whole point of that theme. */
.body--light .action-btn-receive,
.body--light .action-btn-send {
  background: var(--btn-neutral-bg);
  color: var(--btn-neutral-fg);
  border: 1px solid var(--btn-neutral-border);
}

.btn-text {
  font-family: 'Manrope', sans-serif;
  font-size: 0.9375rem; /* 15px */
  font-weight: 600;
  letter-spacing: -0.005em;
  line-height: 1;
}

@media (prefers-reduced-motion: reduce) {
  .action-btn,
  .action-btn:hover,
  .action-btn:active {
    transition: none;
    transform: none;
    filter: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .action-btn,
  .action-btn:hover,
  .action-btn:active {
    transition: none;
    transform: none;
    filter: none;
  }
}

/* Dialog Header Styles */
.dialog_header_dark {
  background: #0C0C0C;
  padding: 1.5rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid #2A342A;
}

.dialog_header_light {
  background: #f8f9fa;
  padding: 1.5rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid #e5e7eb;
}

/* Close Button Styles */
.close_btn_dark {
  color: #B0B0B0;
}

.close_btn_light {
  color: #6b7280;
}

/* Dialog Content */
.dialog-content {
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

/* Payment Input Section */
.payment-input-section {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.payment_input_dark :deep(.q-field__control) {
  background: #171717;
  color: #FFF;
  border: 1px solid #2A342A;
  border-radius: 12px;
}

.payment_input_light :deep(.q-field__control) {
  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border-card);
  border-radius: 12px;
}

.input-actions {
  display: flex;
  gap: 0.75rem;
}

.scan_btn_dark,
.paste_btn_dark {
  flex: 1;
  height: 44px;
  border-radius: 12px;
  font-weight: 500;
  transition: all 0.2s ease;
  color: #15DE72;
  border: 1px solid #15DE72;
  background: rgba(21, 222, 114, 0.1);
}

.scan_btn_light,
.paste_btn_light {
  flex: 1;
  height: 44px;
  border-radius: 12px;
  font-weight: 500;
  transition: all 0.2s ease;
  color: #059573;
  border: 1px solid #059573;
  background: rgba(5, 149, 115, 0.05);
}

.scan_btn_dark:hover,
.paste_btn_dark:hover {
  background: rgba(21, 222, 114, 0.2);
  transform: translateY(-1px);
}

.scan_btn_light:hover,
.paste_btn_light:hover {
  background: rgba(5, 149, 115, 0.1);
  transform: translateY(-1px);
}

/* Payment Type Section */
.payment_type_dark {
  background: rgba(21, 222, 114, 0.1);
  border: 1px solid rgba(21, 222, 114, 0.3);
  border-radius: 12px;
  padding: 1rem;
}

.payment_type_light {
  background: rgba(5, 149, 115, 0.05);
  border: 1px solid rgba(5, 149, 115, 0.2);
  border-radius: 12px;
  padding: 1rem;
}

.type-indicator {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.type-icon {
  color: #15DE72;
  font-weight: 500;
}

.type_label_dark {
  color: #15DE72;
  font-weight: 500;
}

.type_label_light {
  color: #059573;
  font-weight: 500;
}

/* Amount Section */
.amount_section_dark {
  background: #171717;
  border: 1px solid #2A342A;
  border-radius: 12px;
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.amount_section_light {
  background: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.amount_limits_dark {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.875rem;
  color: #B0B0B0;
  background: #0C0C0C;
  padding: 0.75rem;
  border-radius: 8px;
  border: 1px solid #2A342A;
}

.amount_limits_light {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.875rem;
  color: var(--text-secondary);
  background: var(--bg-input);
  padding: 0.75rem;
  border-radius: 8px;
  border: 1px solid var(--border-card);
}

.limits-icon {
  color: #3b82f6;
  font-size: 16px;
}

/* Payment Content */
.payment-content {
  padding: 1.5rem;
}

.payment-info {
  text-align: center;
}

/* SA Retailer Merchant Info */
.merchant-info {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid rgba(128, 128, 128, 0.2);
}

.merchant-info-left {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.merchant-logo {
  width: 44px;
  height: 44px;
  object-fit: contain;
  border-radius: 10px;
  flex-shrink: 0;
}

.merchant-text {
  display: flex;
  flex-direction: column;
}

.merchant-name {
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.3;
}

.merchant-zar {
  font-size: 1.1rem;
  font-weight: 700;
  color: #10b981;
  line-height: 1.3;
}

.merchant-countdown {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 0.85rem;
  font-weight: 500;
  color: #9ca3af;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.countdown-urgent {
  color: #ef4444;
  animation: countdown-pulse 1s ease-in-out infinite;
}

.denomination-spin {
  animation: denomination-rotate 0.5s ease-in-out;
}

.denomination-toggle-icon {
  cursor: pointer;
  opacity: 0.7;
  transition: opacity 0.2s;
}

.denomination-toggle-icon:hover {
  opacity: 1;
}

@keyframes denomination-rotate {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

@keyframes countdown-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.amount-zar-secondary {
  font-size: 0.9rem;
  margin-top: 0.25rem;
  opacity: 0.8;
}

.rate-warning {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 0.75rem;
  color: #f59e0b;
  margin-bottom: 0.75rem;
  justify-content: center;
}

.payment-amount {
  margin-bottom: 1.5rem;
}

.amount_display_dark {
  font-size: 2rem;
  font-weight: 700;
  color: #FFF;
  margin-bottom: 0.5rem;
}

.amount_display_light {
  font-size: 2rem;
  font-weight: 700;
  color: #1f2937;
  margin-bottom: 0.5rem;
}

.amount_fiat_dark {
  font-size: 1rem;
  color: #B0B0B0;
}

.amount_fiat_light {
  font-size: 1rem;
  color: #6b7280;
}

/* Payment Details */
.payment_details_dark {
  background: #171717;
  border-radius: 12px;
  padding: 1rem;
  margin-bottom: 1.5rem;
  border: 1px solid #2A342A;
}

.payment_details_light {
  background: #f9fafb;
  border-radius: 12px;
  padding: 1rem;
  margin-bottom: 1.5rem;
  border: 1px solid #e5e7eb;
}

.detail-item {
  display: flex;
  justify-content: space-between;
  margin-bottom: 0.5rem;
}

.detail-item:last-child {
  margin-bottom: 0;
}

.detail_label_dark {
  font-weight: 500;
  color: #B0B0B0;
}

.detail_label_light {
  font-weight: 500;
  color: #6b7280;
}

.detail_value_dark {
  color: #FFF;
  word-break: break-all;
}

.detail_value_light {
  color: #1f2937;
  word-break: break-all;
}

/* Fee estimate states */
.fee-loading {
  color: #9ca3af;
  font-style: italic;
}

.fee-free {
  color: #10B981;
  font-weight: 500;
}

/* Amount Input Section */
.amount-input-section {
  text-align: left;
}

.amount_input_dark :deep(.q-field__control),
.comment_input_dark :deep(.q-field__control) {
  background: #171717;
  color: #FFF;
  border: 1px solid #2A342A;
  border-radius: 12px;
  margin-bottom: 1rem;
}

.amount_input_light :deep(.q-field__control),
.comment_input_light :deep(.q-field__control) {
  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border-card);
  border-radius: 12px;
  margin-bottom: 1rem;
}

/* Payment Actions */
.payment_actions_dark {
  background: #0C0C0C;
  border-top: 1px solid #2A342A;
}

.payment_actions_light {
  background: var(--bg-primary);
  border-top: 1px solid var(--border-card);
}

.cancel_btn_dark {
  color: #B0B0B0;
}

.cancel_btn_light {
  color: var(--text-secondary);
}

/* Invoice Form */
.invoice-form {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.description_input_dark :deep(.q-field__control) {
  background: #171717;
  color: #FFF;
  border: 1px solid #2A342A;
  border-radius: 12px;
}

.description_input_light :deep(.q-field__control) {
  background: var(--bg-input);
  color: var(--text-primary);
  border: 1px solid var(--border-card);
  border-radius: 12px;
}

.create-invoice-btn {
  width: 100%;
  height: 52px;
  border-radius: 16px;
  font-weight: 600;
  font-size: 1rem;
  transition: all 0.2s ease;
}

/* Invoice Result */
.invoice-result {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  text-align: center;
}

/* Payment Success State */
.payment_success_dark {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 2rem 1rem;
  background: rgba(21, 222, 114, 0.1);
  border: 2px solid rgba(21, 222, 114, 0.3);
  border-radius: 16px;
  text-align: center;
}

.payment_success_light {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 2rem 1rem;
  background: rgba(34, 197, 94, 0.05);
  border: 2px solid rgba(34, 197, 94, 0.2);
  border-radius: 16px;
  text-align: center;
}

.success-icon {
  margin-bottom: 0.5rem;
}

.success_text_dark {
  font-size: 1.5rem;
  font-weight: 700;
  color: #15DE72;
  margin-bottom: 0.5rem;
}

.success_text_light {
  font-size: 1.5rem;
  font-weight: 700;
  color: #059669;
  margin-bottom: 0.5rem;
}

.success_amount_dark {
  font-size: 1.25rem;
  font-weight: 600;
  color: #15DE72;
}

.success_amount_light {
  font-size: 1.25rem;
  font-weight: 600;
  color: #059573;
}

/* Compact Invoice */
.compact-invoice {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  text-align: center;
}

.qr_code_section_dark,
.qr_code_section_light {
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 1rem;
  border-radius: 16px;
  margin-bottom: 0.75rem;
  width: 100%;
  max-width: 280px;
  margin-left: auto;
  margin-right: auto;
  box-sizing: border-box;
}

.qr_code_section_dark {
  background: #FFF;
  border: 1px solid #2A342A;
}

.qr_code_section_light {
  background: white;
  border: 1px solid #e5e7eb;
}

.qr-code {
  border-radius: 8px;
  overflow: hidden;
  width: 100%;
  height: auto;
  max-width: 240px;
}

.qr-code-section.compact .qr-code {
  max-width: 200px;
}

.invoice_info_compact_dark {
  text-align: center;
  padding: 0.75rem;
  background: #171717;
  border-radius: 12px;
  margin-bottom: 1rem;
  border: 1px solid #2A342A;
}

.invoice_info_compact_light {
  text-align: center;
  padding: 0.75rem;
  background: #f8f9fa;
  border-radius: 12px;
  margin-bottom: 1rem;
  border: 1px solid #e5e7eb;
}

.amount_compact_dark {
  font-size: 1.25rem;
  font-weight: 700;
  color: #15DE72;
  margin-bottom: 0.25rem;
}

.amount_compact_light {
  font-size: 1.25rem;
  font-weight: 700;
  color: #059573;
  margin-bottom: 0.25rem;
}

.description_compact_dark {
  color: #B0B0B0;
  font-size: 0.8rem;
  font-weight: 500;
  margin-bottom: 0.75rem;
}

.description_compact_light {
  color: #6b7280;
  font-size: 0.8rem;
  font-weight: 500;
  margin-bottom: 0.75rem;
}

.waiting_indicator_compact_dark {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.waiting_indicator_compact_light {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.waiting_text_compact_dark {
  font-size: 0.875rem;
  color: #3b82f6;
  font-weight: 500;
}

.waiting_text_compact_light {
  font-size: 0.875rem;
  color: #3b82f6;
  font-weight: 500;
}

/* Copy Invoice Button */
.copy_invoice_btn_compact_dark {
  width: 100%;
  height: 40px;
  border-radius: 8px;
  font-weight: 500;
  font-size: 0.875rem;
  transition: all 0.2s ease;
  color: #15DE72;
  background: rgba(21, 222, 114, 0.1);
  border: 1px solid #15DE72;
}

.copy_invoice_btn_compact_light {
  width: 100%;
  height: 40px;
  border-radius: 8px;
  font-weight: 500;
  font-size: 0.875rem;
  transition: all 0.2s ease;
  color: #059573;
  background: rgba(5, 149, 115, 0.05);
  border: 1px solid #059573;
}

.copy_invoice_btn_compact_dark:hover {
  background: #15DE72;
  color: #0C0C0C;
}

.copy_invoice_btn_compact_light:hover {
  background: #059573;
  color: white;
}

/* Static Invoice */
.static-invoice {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  text-align: center;
}

.amount-section {
  padding: 1rem;
}

.amount_value_dark {
  font-size: 1.5rem;
  font-weight: 700;
  color: #15DE72;
  margin-bottom: 0.5rem;
}

.amount_value_light {
  font-size: 1.5rem;
  font-weight: 700;
  color: #059573;
  margin-bottom: 0.5rem;
}

.description_text_dark {
  color: #B0B0B0;
  font-size: 0.875rem;
  font-weight: 500;
}

.description_text_light {
  color: #6b7280;
  font-size: 0.875rem;
  font-weight: 500;
}

.copy_invoice_btn_dark {
  width: 100%;
  height: 48px;
  border-radius: 12px;
  font-weight: 500;
  transition: all 0.2s ease;
  color: #15DE72;
  border: 1px solid #15DE72;
  background: rgba(21, 222, 114, 0.1);
}

.copy_invoice_btn_light {
  width: 100%;
  height: 48px;
  border-radius: 12px;
  font-weight: 500;
  transition: all 0.2s ease;
  color: #059573;
  border: 1px solid #059573;
  background: rgba(5, 149, 115, 0.05);
}

.copy_invoice_btn_dark:hover {
  background: #15DE72;
  color: #0C0C0C;
}

.copy_invoice_btn_light:hover {
  background: #059573;
  color: white;
}

/* QR Scanner */
.qr_scanner_container_dark {
  height: 300px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid #2A342A;
  background: #171717;
  z-index: 5000;
}

.qr_scanner_container_light {
  height: 300px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid #e5e7eb;
  background: #f8f9fa;
  z-index: 5000;
}

/* Responsive Design */
@media (max-width: 480px) {
  .bottom-actions {
    /* Keep the narrow-viewport side padding but preserve the safe-area
       floor from the base rule. Shorthand padding was erasing the
       padding-bottom calculation on mobile, which was the biggest
       safe-area offender flagged in the audit. */
    padding-left: 1rem;
    padding-right: 1rem;
    padding-top: 0.75rem;
    padding-bottom: max(1.75rem, var(--safe-bottom, 1.75rem));
  }

  .action-buttons {
    gap: 0.75rem;
  }

  .action-btn {
    height: 68px;
    min-height: 68px;
    min-width: 100px;
  }

  .main-content {
    padding: 1rem 1rem 5.5rem 1rem;
  }

  /* The padding above resets the waiting-line room, so phones set it again. */
  .main-content--waiting {
    padding-bottom: 8.5rem;
  }

  .amount-number {
    font-size: 3rem;
  }

  .amount-unit {
    font-size: 1.25rem;
  }

  .dialog-content {
    padding: 1rem;
    gap: 1rem;
  }

  .create-invoice-btn {
    height: 48px;
    font-size: 0.9rem;
  }

  .amount_display_dark,
  .amount_display_light {
    font-size: 1.5rem;
  }

  .payment-content {
    padding: 1rem;
  }

  /* QR Code responsive for mobile */
  .qr_code_section_dark,
  .qr_code_section_light {
    max-width: 240px;
    padding: 0.75rem;
  }

  .qr-code {
    max-width: 200px;
  }

  .qr-code-section.compact .qr-code {
    max-width: 160px;
  }
}

/* Extra small screens (320px and below) */
@media (max-width: 360px) {
  .qr_code_section_dark,
  .qr_code_section_light {
    max-width: 200px;
    padding: 0.5rem;
  }

  .qr-code {
    max-width: 160px;
  }

  .qr-code-section.compact .qr-code {
    max-width: 140px;
  }

  .amount_compact_dark,
  .amount_compact_light {
    font-size: 1.1rem;
  }

  .compact-invoice {
    gap: 1rem;
  }
}

/* Arkade background maintenance (VTXO renew/recover) */
.arkade-maintenance {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: 'Manrope', sans-serif;
  font-size: 12px;
  color: var(--text-muted);
  margin: 2px 0 -4px;
}

/* Save Contact Dialog */
.save-contact-dialog :deep(.q-dialog__backdrop) {
  background: rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.save-contact-card {
  width: 100%;
  max-width: 400px;
  border-radius: 24px;
}

.save-contact-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 1rem 1.25rem;
  border-bottom: 1px solid rgba(128, 128, 128, 0.2);
}

.save-contact-content {
  padding: 1.25rem;
}

.save-contact-actions {
  border-top: 1px solid rgba(128, 128, 128, 0.2);
  padding: 0.75rem 1rem;
}

.save-btn {
  color: #15DE72 !important;
  font-weight: 600;
}

.save-btn:disabled {
  color: #6b7280 !important;
  opacity: 0.5;
}

/* Save input styles - dark mode */
.save-input-dark :deep(.q-field__control) {
  border-color: rgba(255, 255, 255, 0.2) !important;
}

.save-input-dark :deep(.q-field--focused .q-field__control) {
  border-color: #15DE72 !important;
}

.save-input-dark :deep(.q-field__label) {
  color: #B0B0B0;
}

.save-input-dark :deep(.q-field--focused .q-field__label),
.save-input-dark :deep(.q-field--float .q-field__label) {
  color: #15DE72 !important;
}

.save-input-dark :deep(.q-field__native) {
  color: #FFF !important;
}

/* Save input styles - light mode */
.save-input-light :deep(.q-field__control) {
  border-color: rgba(0, 0, 0, 0.15) !important;
}

.save-input-light :deep(.q-field--focused .q-field__control) {
  border-color: #15DE72 !important;
}

.save-input-light :deep(.q-field__label) {
  color: #6B7280;
}

.save-input-light :deep(.q-field--focused .q-field__label),
.save-input-light :deep(.q-field--float .q-field__label) {
  color: #15DE72 !important;
}

.save-input-light :deep(.q-field__native) {
  color: #212121 !important;
}

/* Bitcoin Incoming Chip (q-chip) */
.btc-chip {
  margin-left: 12px;
  font-family: 'Manrope', sans-serif;
  font-size: 12px;
  font-weight: 600;
  color: #F7931A !important;
}

.btc-chip-dark {
  background: rgba(247, 147, 26, 0.2) !important;
  border: 1px solid rgba(247, 147, 26, 0.4) !important;
}

.btc-chip-light {
  background: rgba(247, 147, 26, 0.12) !important;
  border: 1px solid rgba(247, 147, 26, 0.3) !important;
}

/* NFC-ready badge next to the logo. Quiet pill: present enough to "feature"
   tap-to-pay, restrained enough not to compete with the logo. */
.nfc-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  padding: 3px 8px;
  border-radius: 999px;
  border: none;
  cursor: pointer;
  font-family: 'Manrope', sans-serif;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1;
}
.nfc-badge-dark {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-secondary, #9ca3af);
}
.nfc-badge-light {
  background: rgba(17, 24, 39, 0.06);
  color: var(--text-secondary, #6b7280);
}

/* Animation for chip */
.btc-banner-fade-enter-active,
.btc-banner-fade-leave-active {
  transition: all 0.3s ease;
}

.btc-banner-fade-enter-from,
.btc-banner-fade-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}
.withdraw-review-context { margin: 0; font-size: .9375rem; line-height: 1.5; overflow-wrap: anywhere; }
.withdraw-card-result { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 8px 16px 4px; }
.withdraw-card-result h3 { margin: 14px 0 0; font-size: 1.25rem; font-weight: 800; line-height: 1.3; letter-spacing: -0.01em; color: var(--text-primary); }
.withdraw-card-result p { margin: 0; max-width: 260px; font-size: .875rem; line-height: 1.45; color: var(--text-muted); }
.withdraw-card-done { margin-top: 18px; width: 100%; height: 52px; border: none; border-radius: 16px; background: var(--bg-input); color: var(--text-primary); font-family: 'Manrope', sans-serif; font-size: 1rem; font-weight: 700; cursor: pointer; }
</style>

<style>
/* Dialog-plugin cards are teleported outside the wallet page. */
.voucher-remove-dialog {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 48px);
  overflow: hidden;
  background: var(--bg-card);
  color: var(--text-primary);
  border-radius: 20px;
}
.voucher-remove-dialog .q-dialog__title { flex-shrink: 0; font-size: 1.25rem; line-height: 1.3; }
.voucher-remove-dialog .q-dialog__message { overflow-y: auto; min-height: 0; font-size: 1rem; line-height: 1.5; color: var(--text-secondary); }
.voucher-remove-dialog .q-card__actions { flex-shrink: 0; gap: 8px; flex-wrap: wrap; padding: 8px 16px 16px; }
.voucher-remove-dialog .q-btn { min-height: 44px; font-size: 1rem; line-height: 1.4; margin: 0; }
.voucher-remove-dialog .voucher-cancel-action { color: var(--brand-accent-text); }
.voucher-remove-dialog .voucher-danger-action { color: #b42318; }
.body--dark .voucher-remove-dialog .voucher-danger-action { color: #ffb4ab; }
</style>
