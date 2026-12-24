<!--
  InternalTransferModal
  Clean 3-step transfer flow between connected wallets.
  iOS-inspired design with Vue 3 Composition API.
-->
<template>
  <q-dialog
    v-model="isVisible"
    position="bottom"
    @hide="resetState"
  >
    <q-card class="modal-card" :class="themeClass">
      <!-- Header -->
      <header class="modal-header">
        <div class="header-left">
          <Icon icon="tabler:arrows-exchange" width="22" height="22" class="header-icon" />
          <h2 class="header-title">{{ $t('Transfer funds') }}</h2>
        </div>
        <q-btn flat round dense class="close-btn" @click="close">
          <Icon icon="tabler:x" width="20" height="20" />
        </q-btn>
      </header>

      <!-- Step Indicator -->
      <nav v-if="!state.transferComplete" class="step-nav">
        <template v-for="(step, i) in STEPS" :key="step.key">
          <div class="step" :class="{ active: state.currentStep >= i + 1 }">
            <span class="step-dot">{{ i + 1 }}</span>
            <span class="step-label">{{ $t(step.label) }}</span>
          </div>
          <div v-if="i < STEPS.length - 1" class="step-line" :class="{ active: state.currentStep > i + 1 }" />
        </template>
      </nav>

      <!-- Content -->
      <main class="modal-body">
        <!-- Step 1: Select Wallets -->
        <section v-if="state.currentStep === 1" class="step-panel">
          <div v-if="state.isReconnecting" class="banner banner--info">
            <q-spinner-dots size="14px" />
            <span>{{ $t('Connecting wallets…') }}</span>
          </div>

          <div class="field">
            <label class="field-label">{{ $t('From') }}</label>
            <button type="button" class="wallet-btn" :class="{ selected: state.fromWallet }" @click="state.showFromPicker = true">
              <template v-if="state.fromWallet">
                <WalletAvatar :type="state.fromWallet.type" :wallet-id="state.fromWallet.id" />
                <div class="wallet-meta">
                  <span class="wallet-name">{{ state.fromWallet.name }}</span>
                  <span class="wallet-bal">{{ fmt(state.fromWallet.balance) }}</span>
                </div>
              </template>
              <template v-else>
                <Icon icon="tabler:wallet" width="20" height="20" class="placeholder-icon" />
                <span class="placeholder-text">{{ $t('Select source wallet') }}</span>
              </template>
              <Icon icon="tabler:chevron-right" width="16" height="16" class="chevron" />
            </button>
          </div>

          <div class="direction">
            <div class="direction-line"></div>
            <div class="direction-icon"><Icon icon="tabler:arrow-down" width="14" height="14" /></div>
            <div class="direction-line-bottom"></div>
          </div>

          <div class="field">
            <label class="field-label">{{ $t('To') }}</label>
            <button type="button" class="wallet-btn" :class="{ selected: state.toWallet }" @click="state.showToPicker = true">
              <template v-if="state.toWallet">
                <WalletAvatar :type="state.toWallet.type" :wallet-id="state.toWallet.id" />
                <div class="wallet-meta">
                  <span class="wallet-name">{{ state.toWallet.name }}</span>
                  <span class="wallet-bal">{{ fmt(state.toWallet.balance) }}</span>
                </div>
              </template>
              <template v-else>
                <Icon icon="tabler:wallet" width="20" height="20" class="placeholder-icon" />
                <span class="placeholder-text">{{ $t('Select destination wallet') }}</span>
              </template>
              <Icon icon="tabler:chevron-right" width="16" height="16" class="chevron" />
            </button>
          </div>

          <div v-if="sameWalletSelected" class="banner banner--warn">
            <Icon icon="tabler:alert-triangle" width="16" height="16" />
            <span>{{ $t('Select different wallets') }}</span>
          </div>
        </section>

        <!-- Step 2: Amount -->
        <section v-else-if="state.currentStep === 2" class="step-panel step-panel--center">
          <div class="route-bar">
            <div class="route-wallet">
              <WalletAvatar :type="state.fromWallet?.type" :wallet-id="state.fromWallet?.id" size="sm" />
              <span class="route-wallet-name">{{ state.fromWallet?.name }}</span>
            </div>
            <div class="route-arrow">
              <Icon icon="tabler:arrow-right" width="14" height="14" />
            </div>
            <div class="route-wallet">
              <WalletAvatar :type="state.toWallet?.type" :wallet-id="state.toWallet?.id" size="sm" />
              <span class="route-wallet-name">{{ state.toWallet?.name }}</span>
            </div>
          </div>
          <div class="amount-row">
            <input
              ref="amountInputRef"
              v-model="state.amount"
              type="number"
              inputmode="numeric"
              class="amount-input"
              placeholder="0"
              @input="onAmountInput"
            />
            <span class="amount-unit">{{ bitcoinUnit }}</span>
          </div>
          <p class="hint">{{ $t('Available') }}: {{ fmt(state.fromWallet?.balance || 0) }}</p>
          <div class="quick-row">
            <button v-for="p in [25, 50, 75]" :key="p" type="button" class="quick-chip" @click="setPercent(p)">{{ formatPercent(p) }}</button>
            <button type="button" class="quick-chip quick-chip--max" @click="setMax">{{ $t('Max') }}</button>
          </div>
          <!-- "Max" says what it keeps back, as a figure. -->
          <p v-if="maxKeptText" class="fee-hint">
            <Icon icon="tabler:info-circle" width="12" height="12" />
            {{ maxKeptText }}
          </p>
          <div v-if="state.amountError" class="banner banner--error">
            <Icon icon="tabler:alert-circle" width="14" height="14" />
            <span>{{ state.amountError }}</span>
          </div>
        </section>

        <!-- Step 3: Confirm -->
        <section v-else-if="state.currentStep === 3 && !state.transferComplete" class="step-panel step-panel--center">
          <div class="confirm-amount">{{ fmt(amountSats() || 0) }}</div>
          <div class="confirm-flow">
            <div class="confirm-wallet">
              <WalletAvatar :type="state.fromWallet?.type" :wallet-id="state.fromWallet?.id" size="sm" />
              <span>{{ state.fromWallet?.name }}</span>
            </div>
            <div class="flow-connector">
              <div class="connector-line"></div>
              <div class="connector-arrow"><Icon icon="tabler:arrow-right" width="12" height="12" /></div>
              <div class="connector-line"></div>
            </div>
            <div class="confirm-wallet">
              <WalletAvatar :type="state.toWallet?.type" :wallet-id="state.toWallet?.id" size="sm" />
              <span>{{ state.toWallet?.name }}</span>
            </div>
          </div>
          <!-- What the transfer can cost, said before it is confirmed, in the
               payment review's words: a limit the send is held to ("Up to"),
               "Free", or one line where the wallet cannot tell beforehand. -->
          <div class="cost-rows">
            <div class="cost-row">
              <template v-if="transferCost.feeText">
                <span>{{ $t('Network fee') }}</span>
                <span>{{ transferCost.feeText }}</span>
              </template>
              <span v-else role="status">{{ transferCost.feeNote }}</span>
            </div>
            <div class="cost-row cost-row--total">
              <span>{{ $t('Total') }}</span>
              <strong>{{ transferCost.totalText }}</strong>
            </div>
          </div>
        </section>

        <!--
          Success panel.

          Uses the shared SuccessCheckmark + the same uppercase
          label / bold numeric anchor pattern as PaymentConfirmation
          and BatchSendModal step 5. The "From → To" route stays —
          it's the one piece of context unique to this flow and it
          tells the user which side of the move they're looking at.
        -->
        <section v-if="state.transferComplete" class="step-panel step-panel--center transfer-success">
          <SuccessCheckmark :animate="state.transferComplete" accent="green" />
          <div class="success-label">{{ $t('Transfer complete') }}</div>
          <!-- What was moved, and what it cost when the paying wallet reports it. -->
          <div class="success-amount">{{ fmt(state.movedSats) }}</div>
          <div v-if="state.feePaidSats > 0" class="success-route">{{ $t('Network fee') }} · {{ fmt(state.feePaidSats) }}</div>
          <div class="success-route">{{ state.fromWallet?.name }} → {{ state.toWallet?.name }}</div>
        </section>

      </main>

      <!-- Footer -->
      <footer v-if="state.transferComplete" class="modal-footer completion-actions">
        <q-btn v-if="detailsRoute" :to="detailsRoute" unelevated no-caps
          class="completion-button completion-button--details" :loading="openingDetails"
          :aria-label="$t('Transaction details')" @click="openDetails">
          {{ $t('TX details') }}
        </q-btn>
        <q-btn unelevated no-caps class="completion-button completion-button--done" :disable="openingDetails" @click="close">
          {{ $t('Done') }}
        </q-btn>
      </footer>
      <footer v-else class="modal-footer">
        <q-btn v-if="state.currentStep > 1 && !state.isTransferring" flat no-caps class="btn-back" @click="goBack">
          <Icon icon="tabler:arrow-left" width="16" height="16" />
          <span>{{ $t('Back') }}</span>
        </q-btn>
        <q-space />
        <q-btn unelevated no-caps class="btn-main" :disable="!canProceed" :loading="state.isTransferring" @click="goNext">
          <span>{{ state.currentStep < 3 ? $t('Continue') : $t('Transfer now') }}</span>
          <Icon v-if="state.currentStep < 3" icon="tabler:arrow-right" width="16" height="16" />
        </q-btn>
      </footer>
    </q-card>

    <!-- Picker: From -->
    <q-dialog v-model="state.showFromPicker" position="bottom">
      <q-card class="picker-card" :class="themeClass">
        <header class="picker-header">
          <h3>{{ $t('Select source wallet') }}</h3>
          <q-btn flat round dense v-close-popup>
            <Icon icon="tabler:x" width="20" height="20" />
          </q-btn>
        </header>
        <div class="picker-list">
          <button
            v-for="w in wallets"
            :key="w.id"
            type="button"
            class="picker-row"
            :class="{ selected: w.id === state.fromWallet?.id, disabled: !w.canSend }"
            :disabled="!w.canSend"
            @click="pickFrom(w)"
          >
            <WalletAvatar :type="w.type" :wallet-id="w.id" />
            <div class="wallet-meta">
              <span class="wallet-name">{{ w.name }}</span>
              <span class="wallet-bal" :class="{ muted: !w.balance }">{{ fmt(w.balance) }}</span>
            </div>
            <StatusDot :status="connStatus[w.id]" />
            <Icon v-if="w.id === state.fromWallet?.id" icon="tabler:check" width="18" height="18" class="check" />
            <span v-else-if="!w.canSend" class="hint-text">{{ sourceBlockedReason(w) }}</span>
          </button>
        </div>
      </q-card>
    </q-dialog>

    <!-- Picker: To -->
    <q-dialog v-model="state.showToPicker" position="bottom">
      <q-card class="picker-card" :class="themeClass">
        <header class="picker-header">
          <h3>{{ $t('Select destination wallet') }}</h3>
          <q-btn flat round dense v-close-popup>
            <Icon icon="tabler:x" width="20" height="20" />
          </q-btn>
        </header>
        <div class="picker-list">
          <button
            v-for="w in wallets"
            :key="w.id"
            type="button"
            class="picker-row"
            :class="{ selected: w.id === state.toWallet?.id, disabled: w.id === state.fromWallet?.id || !w.canReceive }"
            :disabled="w.id === state.fromWallet?.id || !w.canReceive"
            @click="pickTo(w)"
          >
            <WalletAvatar :type="w.type" :wallet-id="w.id" />
            <div class="wallet-meta">
              <span class="wallet-name">{{ w.name }}</span>
              <span class="wallet-bal">{{ fmt(w.balance) }}</span>
            </div>
            <StatusDot :status="connStatus[w.id]" />
            <Icon v-if="w.id === state.toWallet?.id" icon="tabler:check" width="18" height="18" class="check" />
            <span v-else-if="w.id === state.fromWallet?.id" class="hint-text">{{ $t('Source') }}</span>
            <span v-else-if="!w.canReceive" class="hint-text">{{ $t("Can't receive") }}</span>
          </button>
        </div>
      </q-card>
    </q-dialog>
  </q-dialog>
</template>

<script setup>
import { ref, reactive, computed, watch, nextTick, h, getCurrentInstance } from 'vue';
import { parsePaymentAmount } from '../utils/paymentAmountInput.js';
import { formatPaymentAmount, formatPercent } from '../utils/amountFormatting.js';
import { FEE_LIMIT_HOLDER, feeLimitHolder, unquotedFeeLimitSats, paymentFeeText, paymentTotalText } from '../utils/payingWallets.js';
import { useQuasar } from 'quasar';
import { useWalletStore } from '../stores/wallet';
import { haptics } from '../utils/haptics';
import SuccessCheckmark from './SuccessCheckmark.vue';
import ArkadeLogo from './ArkadeLogo.vue';
import { internalTransferDetailsRoute } from '../utils/internalTransferDetails.js';

// vue-i18n is configured in legacy mode (see src/boot/i18n.js), so
// useI18n() throws "Not available in legacy mode". Reach $t through the
// component proxy — same pattern as BatchSendModal.
const { proxy } = getCurrentInstance();
const t = (key, params) => proxy.$t(key, params);

/**
 * The typed amount in whole units, or null when it is not one: a decimal is
 * refused, never cut off (2.5 must not become 2).
 */
const amountSats = () => parsePaymentAmount(state.amount, { locales: [proxy.$i18n?.locale, undefined], precision: 0 });

// ─────────────────────────────────────────────────────────────
// Sub-components (functional)
// ─────────────────────────────────────────────────────────────
const WalletAvatar = {
  props: { type: String, walletId: String, size: { type: String, default: 'md' } },
  setup(props) {
    const cls = computed(() => ['avatar', props.size === 'sm' && 'avatar--sm'].filter(Boolean));
    return () => h('div', { class: cls.value }, [
      // Spark - white fill
      props.type === 'spark' && h('svg', { width: '20', height: '19', viewBox: '0 0 135 128', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' }, [
        h('path', {
          'fill-rule': 'evenodd',
          'clip-rule': 'evenodd',
          d: 'M79.4319 49.3554L81.7454 0H52.8438L55.1573 49.356L8.9311 31.9035L0 59.3906L47.6565 72.4425L16.7743 111.012L40.1562 128L67.2966 86.7083L94.4358 127.998L117.818 111.01L86.9359 72.4412L134.587 59.3907L125.656 31.9036L79.4319 49.3554ZM67.2944 66.062L67.2941 66.0609H67.2932L67.2924 66.0635L67.2944 66.062Z',
          fill: 'white'
        })
      ]),
      // NWC - gradient fill (yellow/orange)
      props.type === 'nwc' && h('svg', { width: '20', height: '20', viewBox: '0 0 257 256', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' }, [
        h('defs', {}, [
          h('linearGradient', { id: `nwc_grad_${props.walletId || 'def'}`, x1: '123.989', y1: '10.4384', x2: '123.989', y2: '249.939', gradientUnits: 'userSpaceOnUse' }, [
            h('stop', { 'stop-color': '#FFCA4A' }),
            h('stop', { offset: '1', 'stop-color': '#F7931A' })
          ])
        ]),
        h('path', {
          d: 'M110.938 31.0639C100.704 20.8691 84.0846 20.9782 73.8873 31.2091L7.91341 97.4141C-2.28517 107.646 -2.15541 123.974 8.07554 134.17L116.246 242.34C126.479 252.534 143.066 252.449 153.263 242.218L185.415 210.066C176.038 219.443 168.322 212.701 159.178 203.595L141.244 185.662C127.63 191.051 111.718 188.374 100.688 177.365L87.0221 163.699C86.5623 163.243 86.2075 162.767 85.9582 162.17C85.7089 161.572 85.5803 160.931 85.5797 160.284C85.5792 159.637 85.7067 158.995 85.955 158.398C86.2033 157.8 86.5923 157.293 87.0513 156.837L94.7848 149.103L77.9497 132.268C75.3144 129.638 74.8841 125.391 77.2407 122.522C79.9345 119.228 84.8188 119.053 87.7741 122.002L104.837 139.051L116.394 127.494L99.5187 110.661C96.8822 108.03 96.4531 103.784 98.8298 100.895C99.4602 100.128 100.244 99.5006 101.131 99.0542C102.019 98.6077 102.989 98.3518 103.981 98.3028C104.973 98.2538 105.964 98.4129 106.891 98.7697C107.818 99.1266 108.66 99.6733 109.363 100.375L126.495 117.393L133.755 110.132C134.211 109.673 134.66 109.259 135.258 109.01C135.855 108.761 136.496 108.632 137.144 108.632C137.791 108.631 138.432 108.758 139.03 109.006C139.628 109.254 140.171 109.618 140.628 110.077L154.316 123.738C165.208 134.609 168.056 150.431 162.964 163.943L180.901 181.88C190.045 190.985 197.696 197.785 207.074 188.408L247.645 147.836C237.893 157.588 229.881 150.075 220.244 140.446L110.938 31.0639Z',
          fill: `url(#nwc_grad_${props.walletId || 'def'})`
        }),
        h('path', {
          d: 'M187.641 13.0273L153.153 47.4873L229.781 124.116C237.116 131.419 243.491 137.239 250.565 134.417C254.654 132.787 257.461 128.351 255.894 124.238C219.227 28.0253 219.212 28.0238 214.348 17.507C209.484 6.99014 195.804 4.76016 187.641 13.0273Z',
          fill: '#897FFF'
        })
      ]),
      // LNbits - pink fill
      props.type === 'lnd' && h('img', { src:'/LND/lnd-logo.png', alt:'', width:18, height:18, style:'background:white;border-radius:4px' }),
      props.type === 'lnbits' && h('svg', { width: '18', height: '18', viewBox: '0 0 502 902', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' }, [
        h('path', {
          d: 'M158.566 493.857L1 901L450.49 355.202H264.831L501.791 1H187.881L36.4218 493.857H158.566Z',
          fill: '#FF1FE1'
        })
      ]),
      // Arkade brand mark: follows the theme (purple light, red dark)
      props.type === 'arkade' && h(ArkadeLogo, { variant: 'mark', size: 20 }),
      // Default wallet icon
      !['spark', 'nwc', 'lnbits', 'arkade','lnd'].includes(props.type) && h('svg', { width: '18', height: '18', viewBox: '0 0 24 24', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' }, [
        h('path', {
          d: 'M19 7h-1V6a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-8a3 3 0 0 0-3-3zm-4 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2z',
          fill: 'white'
        })
      ])
    ].filter(Boolean));
  }
};

const StatusDot = {
  props: { status: String },
  setup(props) {
    return () => h('span', { class: 'status-dot' }, [
      props.status === 'connecting' && h('span', { class: 'dot dot--loading' }),
      props.status === 'connected' && h('span', { class: 'dot dot--ok' }),
      props.status === 'pin_required' && h('span', { class: 'dot dot--warn' }),
      props.status === 'failed' && h('span', { class: 'dot dot--error' })
    ]);
  }
};

// ─────────────────────────────────────────────────────────────
// Props / Emits
// ─────────────────────────────────────────────────────────────
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  // Preselects the source (Settings' "Move funds" before removing a wallet);
  // the active wallet otherwise.
  fromWalletId: { type: String, default: null },
});
const emit = defineEmits(['update:modelValue', 'transfer-complete']);

// ─────────────────────────────────────────────────────────────
// Composables
// ─────────────────────────────────────────────────────────────
const $q = useQuasar();
const store = useWalletStore();

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────
const STEPS = [
  { key: 'select', label: 'Select' },
  { key: 'amount', label: 'Amount' },
  { key: 'confirm', label: 'Confirm' }
];

// ─────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────
const amountInputRef = ref(null);
const openingDetails = ref(false);
const connStatus = reactive({});

const state = reactive({
  currentStep: 1,
  fromWallet: null,
  toWallet: null,
  amount: '',
  amountError: '',
  showFromPicker: false,
  showToPicker: false,
  isTransferring: false,
  transferComplete: false,
  transactionId: null,
  isReconnecting: false,
  isMaxAmount: false,
  // What "Max" left in the source wallet, and what the finished transfer
  // moved and cost (the fee only when the paying wallet reported one).
  maxKeptSats: 0,
  movedSats: 0,
  feePaidSats: 0,
  // What a node source can send and a node destination can receive (null: no limit known).
  sendLimit: null,
  receiveLimit: null
});

// ─────────────────────────────────────────────────────────────
// Computed
// ─────────────────────────────────────────────────────────────
const isVisible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v)
});

const themeClass = computed(() => $q.dark.isActive ? 'theme-dark' : 'theme-light');
const detailsRoute = computed(() => internalTransferDetailsRoute(state.transactionId, state.fromWallet?.id));
const wallets = computed(() => store.getTransferableWallets());
const sameWalletSelected = computed(() => state.fromWallet && state.toWallet && state.fromWallet.id === state.toWallet.id);

const bitcoinUnit = computed(() => (store.useBip177Format ? '₿' : 'sats'));

/**
 * What the transfer can cost on top of its amount, by what the send is held
 * to. Never a guess:
 *   free     between two Spark wallets: sent only when no fee is quoted.
 *   limit    from a wallet the app holds to a fee limit (feeLimitHolder: a
 *            Spark wallet) to another kind: the wallet refuses a route that
 *            costs more than unquotedFeeLimitSats of the amount.
 *   unknown  from any other wallet: nothing can be said before sending. A
 *            limit the wallet's server holds is stated for an invoice, and
 *            the transfer's invoice is made when it is sent.
 */
const transferCost = computed(() => {
  const amount = amountSats() || 0;
  const from = state.fromWallet?.type;
  if (feeLimitHolder(from) !== FEE_LIMIT_HOLDER.APP) {
    return {
      kind: 'unknown', feeText: '',
      feeNote: t('Fee calculated when sending.'),
      totalText: paymentTotalText(amount, null, false, fmt, t),
    };
  }
  const free = from === 'spark' && state.toWallet?.type === 'spark';
  const feeSats = free ? 0 : unquotedFeeLimitSats(amount, from);
  // Worded by the payment review's own functions (payingWallets).
  return {
    kind: free ? 'free' : 'limit', feeNote: '',
    feeText: paymentFeeText(feeSats, !free, fmt, t),
    totalText: paymentTotalText(amount, feeSats, !free, fmt, t),
  };
});

/** "Max" names what it left in the wallet. */
const maxKeptText = computed(() => (state.isMaxAmount && state.maxKeptSats > 0
  ? t('{amount} stays in {wallet} for the fee.', { amount: fmt(state.maxKeptSats), wallet: state.fromWallet?.name || t('Wallet') })
  : ''));

const canProceed = computed(() => {
  if (state.isTransferring) return false;
  if (state.currentStep === 1) {
    // Read the destination live: its connection's grants can change while open.
    const to = wallets.value.find(w => w.id === state.toWallet?.id);
    return Boolean(state.fromWallet && to?.canReceive && state.fromWallet.id !== to.id);
  }
  if (state.currentStep === 2) return amountSats() > 0 && !state.amountError;
  return true;
});

// ─────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────
// Amounts as Settings writes them ("₿ 1,234" or "1,234 sats"), through the app's formatter.
const fmt = (sats) => formatPaymentAmount(sats || 0, { kind: 'sats', bip177: !!store.useBip177Format });

// ─────────────────────────────────────────────────────────────
// Methods
// ─────────────────────────────────────────────────────────────
async function init() {
  choosePreferredSource();
  // A destination kept from an earlier opening must still be able to receive.
  const keptTo = wallets.value.find(w => w.id === state.toWallet?.id);
  if (!keptTo?.canReceive || keptTo.id === state.fromWallet?.id) state.toWallet = null;
  await reconnectAll();
  // Paying needs a live connection: a wallet that was still connecting at
  // open can be the source now, unless the person already chose one.
  if (!state.fromWallet) {
    choosePreferredSource();
    if (state.toWallet?.id === state.fromWallet?.id) state.toWallet = null;
  }
}

/** The wallet asked for (or the active one) when it can pay; never a kept source that cannot. */
function choosePreferredSource() {
  const preferred = wallets.value.find(w => w.id === (props.fromWalletId || store.activeWalletId));
  if (preferred?.canSend) state.fromWallet = preferred;
  else if (!wallets.value.find(w => w.id === state.fromWallet?.id)?.canSend) state.fromWallet = null;
}

async function reconnectAll() {
  state.isReconnecting = true;
  for (const w of store.wallets) {
    const connected = store.connectionStates[w.id]?.connected;
    connStatus[w.id] = connected ? 'connected' : 'connecting';
  }
  await Promise.allSettled(store.wallets.map(async (w) => {
    if (connStatus[w.id] !== 'connecting') return;
    try {
      await store.ensureWalletConnectedForTransfer(w.id);
      connStatus[w.id] = 'connected';
    } catch (e) {
      connStatus[w.id] = (w.type === 'spark' && e.message?.includes('PIN')) ? 'pin_required' : 'failed';
    }
  }));
  state.isReconnecting = false;
}

/** Why a wallet cannot be the source, in the row's words. */
function sourceBlockedReason(w) {
  if (w.exitRunning) return t('Emergency exit running');
  if (w.receiveOnly) return t('Receive only');
  if (!w.sendAllowed) return t("Can't send");
  return t('No balance');
}

function pickFrom(w) {
  if (!w.canSend) return;
  state.fromWallet = w;
  state.showFromPicker = false;
  if (state.toWallet?.id === w.id) state.toWallet = null;
}

function pickTo(w) {
  if (w.id === state.fromWallet?.id || !w.canReceive) return;
  state.toWallet = w;
  state.showToPicker = false;
}

function setPercent(p) {
  if (!state.fromWallet) return;
  state.isMaxAmount = false;
  state.amount = Math.floor((state.fromWallet.balance || 0) * p / 100).toString();
  validateAmount();
}

/**
 * The most that can be moved so the amount and what the transfer can cost
 * both fit in the balance. Between Spark wallets nothing is kept back.
 * Otherwise the app's fee reserve for the amount stays behind
 * (feeReserveSats: for a Spark wallet exactly the limit the payment is held
 * to, for the others the reserve every "has enough" check uses).
 */
function maxTransferable(balance) {
  if (transferCost.value.kind === 'free') return balance;
  let low = 0;
  let high = balance;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (mid + unquotedFeeLimitSats(mid, state.fromWallet?.type) <= balance) low = mid;
    else high = mid - 1;
  }
  return low;
}

// Load what the chosen node wallets can move now (stores/wallet nodePaymentLimits).
// A newer choice wins: an answer for a wallet no longer chosen is dropped.
async function loadNodeLimits() {
  const fromId = state.fromWallet?.id, toId = state.toWallet?.id;
  state.sendLimit = null;
  state.receiveLimit = null;
  const [from, to] = await Promise.all([
    fromId ? store.nodePaymentLimits(fromId) : null,
    toId ? store.nodePaymentLimits(toId) : null,
  ]);
  if (state.fromWallet?.id !== fromId || state.toWallet?.id !== toId) return;
  state.sendLimit = from?.send ?? null;
  state.receiveLimit = to?.receive ?? null;
  validateAmount();
}
watch(() => [state.fromWallet?.id, state.toWallet?.id], loadNodeLimits);

async function setMax() {
  if (!state.fromWallet) return;
  const balance = Math.max(0, Math.floor(state.fromWallet.balance || 0));
  // The node's send limit already leaves room for its fee limit.
  const nodeMax = state.sendLimit ?? Infinity;
  const maxAmount = Math.min(maxTransferable(balance), nodeMax, state.receiveLimit ?? Infinity);
  state.amount = maxAmount.toString();
  state.maxKeptSats = balance - maxAmount;
  state.isMaxAmount = true;
  validateAmount();
}

function validateAmount() {
  state.amountError = '';
  if (state.amount === '' || state.amount == null) return;
  const n = amountSats();
  if (n === null) state.amountError = t('Check the amount format.');
  else if (n <= 0) state.amountError = t('Amount must be greater than 0');
  else if (n > (state.fromWallet?.balance || 0)) state.amountError = t('Insufficient balance');
  else if (state.sendLimit != null && n > state.sendLimit) state.amountError = t('Your node can send up to {amount}', { amount: fmt(state.sendLimit) });
  else if (state.receiveLimit != null && n > state.receiveLimit) state.amountError = t('Your node can receive up to {amount}', { amount: fmt(state.receiveLimit) });
}

function onAmountInput() {
  state.isMaxAmount = false; // Clear max flag when user manually edits
  validateAmount();
}

function goNext() {
  if (!canProceed.value) return;
  if (state.currentStep < 3) {
    state.currentStep++;
    if (state.currentStep === 2) nextTick(() => amountInputRef.value?.focus());
  } else {
    doTransfer();
  }
}

function goBack() {
  if (state.currentStep > 1) {
    state.currentStep--;
  }
}

async function doTransfer() {
  if (state.isTransferring) return;
  state.isTransferring = true;
  try {
    const amount = amountSats();
    const result = await store.transferBetweenWallets(state.fromWallet.id, state.toWallet.id, amount);
    state.transactionId = result.transactionId;
    // The finished transfer's own figures, not the field's: the amount that
    // was moved and, only when the paying wallet reports one, the fee paid.
    state.movedSats = Number.isSafeInteger(result.amount) && result.amount > 0 ? result.amount : amount;
    const feePaid = Number(result.paymentResult?.fee);
    state.feePaidSats = Number.isSafeInteger(feePaid) && feePaid > 0 ? feePaid : 0;
    state.transferComplete = true;
    haptics.success();
    emit('transfer-complete', { fromWallet: state.fromWallet, toWallet: state.toWallet, amount: state.movedSats });
  } catch (e) {
    if (e?.code === 'PAYMENT_REVIEW_CLOSED') return close();
    if (e?.sendId) close();
    // Surface the failure in the global payment-error dialog so the
    // transfer-fail screen looks the same as every other payment
    // surface. The inline banner that used to live on step 3 has
    // been retired in favour of the dialog.
    store.showPaymentError(e, {
      context: 'transfer',
      walletType: state.fromWallet?.type || null,
      walletName: state.fromWallet?.name,
      route: `Transfer (${state.fromWallet?.name || '?'} → ${state.toWallet?.name || '?'})`,
      amountSats: amountSats() || undefined,
      t: t,
    });
    haptics.error();
  } finally {
    state.isTransferring = false;
  }
}

function resetState() {
  Object.assign(state, {
    currentStep: 1,
    fromWallet: null,
    toWallet: null,
    amount: '',
    amountError: '',
    isTransferring: false,
    transferComplete: false,
    transactionId: null,
    isMaxAmount: false,
    maxKeptSats: 0,
    movedSats: 0,
    feePaidSats: 0,
    isReconnecting: false
  });
  Object.keys(connStatus).forEach(k => delete connStatus[k]);
}

function close() {
  isVisible.value = false;
}

async function openDetails(event, navigate) {
  // Preserve the link's normal new-tab behavior. For in-app navigation, keep
  // the sheet visible until the one destination route is ready: no History
  // detour and no close-animation flash of the wallet underneath.
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (openingDetails.value) return;
  openingDetails.value = true;
  try {
    const failure = await navigate({ returnRouterError: true });
    if (!failure) close();
  } catch {
    $q.notify({ type: 'negative', message: t("Couldn't load details") });
  } finally {
    openingDetails.value = false;
  }
}

// ─────────────────────────────────────────────────────────────
// Watchers
// ─────────────────────────────────────────────────────────────
watch(() => props.modelValue, (open) => { if (open) init(); });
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
}
.theme-light {
  --c-bg: var(--bg-card);
  --c-bg2: var(--bg-input);
  --c-bg3: #e5e5ea;
  --c-text: var(--text-primary);
  --c-text2: var(--text-secondary);
  --c-text3: var(--text-muted);
  --c-border: var(--border-card);
}

/* ════════════════════════════════════════════════════════════
   Modal
   ════════════════════════════════════════════════════════════ */
.modal-card {
  width: 100%;
  max-width: 480px;
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  background: var(--c-bg);
  border: 1px solid var(--c-border);
  border-bottom: none;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px;
  border-bottom: 1px solid var(--c-border);
}
.header-left { display: flex; align-items: center; gap: 10px; }
.header-icon { color: #15DE72; }
.header-title { margin: 0; font-size: 17px; font-weight: 600; color: var(--c-text); }
.close-btn { color: var(--c-text2); }

/* ════════════════════════════════════════════════════════════
   Step Nav
   ════════════════════════════════════════════════════════════ */
.step-nav {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 20px 20px 0;
  gap: 0;
}
.step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  opacity: .35;
  transition: opacity .2s;
}
.step.active { opacity: 1; }
.step-dot {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--c-bg3);
  color: var(--c-text2);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
}
.step.active .step-dot { background: #15DE72; color: #fff; }
.step-label { font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: .3px; color: var(--c-text2); }
.step-line { width: 48px; height: 2px; margin: 13px 8px 0; background: var(--c-bg3); border-radius: 1px; }
.step-line.active { background: #15DE72; }

/* ════════════════════════════════════════════════════════════
   Body
   ════════════════════════════════════════════════════════════ */
.modal-body { padding: 24px 20px; min-height: 220px; }
.step-panel { animation: fadeIn .2s ease; }
.step-panel--center { text-align: center; }
@keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }

/* ════════════════════════════════════════════════════════════
   Field / Wallet Button
   ════════════════════════════════════════════════════════════ */
.field { margin-bottom: 0; }
.field-label { display: block; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; color: var(--c-text2); margin-bottom: 8px; }
.wallet-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--c-bg2);
  border: 2px solid transparent;
  border-radius: 14px;
  cursor: pointer;
  text-align: left;
  transition: border-color .15s, background .15s;
}
.wallet-btn:hover { background: var(--c-bg3); }
.wallet-btn.selected { border-color: #15DE72; }
.wallet-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.wallet-name { font-size: 15px; font-weight: 500; color: var(--c-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wallet-bal { font-size: 13px; color: #15DE72; }
.wallet-bal.muted { color: var(--c-text3); }
.placeholder-icon { color: var(--c-text3); }
.placeholder-text { flex: 1; font-size: 15px; color: var(--c-text3); }
.chevron { color: var(--c-text3); flex-shrink: 0; }

/* ════════════════════════════════════════════════════════════
   Avatar
   ════════════════════════════════════════════════════════════ */
.avatar {
  width: 38px; height: 38px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
  background: #000;
}
.avatar--sm { width: 32px; height: 32px; }
.avatar--sm svg { width: 16px !important; height: 15px !important; }

/* ════════════════════════════════════════════════════════════
   Direction Indicator (elegant vertical connector)
   ════════════════════════════════════════════════════════════ */
.direction {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 0;
  gap: 0;
}
.direction-line {
  width: 2px;
  height: 16px;
  background: linear-gradient(to bottom, var(--c-bg3), #15DE72);
  border-radius: 1px;
}
.direction-icon {
  width: 28px; height: 28px;
  border-radius: 50%;
  background: rgba(21, 222, 114, 0.12);
  border: 2px solid #15DE72;
  color: #15DE72;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
}
.direction-line-bottom {
  width: 2px;
  height: 16px;
  background: linear-gradient(to bottom, #15DE72, var(--c-bg3));
  border-radius: 1px;
}

/* ════════════════════════════════════════════════════════════
   Banners
   ════════════════════════════════════════════════════════════ */
.banner { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 14px; border-radius: 10px; font-size: 13px; font-weight: 500; margin-top: 16px; }
.banner--info { background: rgba(21,222,114,.12); color: #15DE72; margin-top: 0; margin-bottom: 16px; }
.banner--warn { background: rgba(245,158,11,.12); color: #f59e0b; }
.banner--error { background: rgba(239,68,68,.12); color: #ef4444; }
.banner--lg { padding: 14px 16px; font-size: 14px; }

/* ════════════════════════════════════════════════════════════
   Amount Step
   ════════════════════════════════════════════════════════════ */
.route-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 12px 16px;
  margin-bottom: 24px;
  background: var(--c-bg2);
  border-radius: 12px;
}
.route-wallet {
  display: flex;
  align-items: center;
  gap: 8px;
}
.route-wallet-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--c-text);
  max-width: 90px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.route-arrow {
  width: 24px; height: 24px;
  border-radius: 50%;
  background: rgba(21, 222, 114, 0.12);
  color: #15DE72;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.amount-row { display: flex; align-items: baseline; justify-content: center; gap: 8px; margin-bottom: 8px; }
.amount-input {
  width: 180px; font-size: 48px; font-weight: 600; text-align: center;
  background: transparent; border: none; outline: none; color: var(--c-text);
  -moz-appearance: textfield;
}
.amount-input::-webkit-outer-spin-button, .amount-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.amount-input::placeholder { color: var(--c-text3); }
.amount-unit { font-size: 18px; font-weight: 500; color: var(--c-text2); }
.hint { margin: 0 0 24px; font-size: 13px; color: var(--c-text2); }
.quick-row { display: flex; justify-content: center; gap: 10px; }
.quick-chip {
  min-width: 60px; padding: 10px 16px; font-size: 14px; font-weight: 500;
  background: var(--c-bg2); color: var(--c-text); border: none; border-radius: 20px; cursor: pointer;
  transition: background .15s;
}
.quick-chip:hover { background: var(--c-bg3); }
.quick-chip:active { transform: scale(.96); }
.quick-chip--max {
  background: rgba(21, 222, 114, 0.15);
  color: #15DE72;
  font-weight: 600;
}
.quick-chip--max:hover { background: rgba(21, 222, 114, 0.25); }
.fee-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 12px 0 0;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--c-text2);
  background: var(--c-bg2);
  border-radius: 8px;
}

/* ════════════════════════════════════════════════════════════
   Confirm Step
   ════════════════════════════════════════════════════════════ */
.confirm-amount { font-size: 36px; font-weight: 700; color: #15DE72; margin-bottom: 24px; }
.confirm-flow { display: flex; align-items: center; justify-content: center; gap: 12px; margin-bottom: 24px; }
.confirm-wallet { display: flex; flex-direction: column; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; color: var(--c-text); min-width: 80px; }
.flow-connector {
  display: flex;
  align-items: center;
  gap: 0;
}
.connector-line {
  width: 20px;
  height: 2px;
  background: linear-gradient(to right, var(--c-bg3), #15DE72);
}
.connector-line:last-child {
  background: linear-gradient(to right, #15DE72, var(--c-bg3));
}
.connector-arrow {
  width: 24px; height: 24px;
  border-radius: 50%;
  background: rgba(21, 222, 114, 0.12);
  border: 2px solid #15DE72;
  color: #15DE72;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cost-rows { width: 100%; max-width: 320px; margin: 0 auto; display: flex; flex-direction: column; gap: 8px; }
.cost-row { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; color: var(--c-text2); text-align: left; }
.cost-row--total { padding-top: 8px; border-top: 1px solid var(--c-border); color: var(--c-text); }
.cost-row--total strong { font-weight: 700; }

/* ════════════════════════════════════════════════════════════
   Success

   Same visual chrome as PaymentConfirmation + BatchSendModal step 5:
   shared SuccessCheckmark primitive, uppercase tracked label, bold
   numeric anchor for the amount, supporting route line. The
   `.transfer-success` wrapper just adds column gap + bottom padding
   so the panel breathes inside the modal.
   ════════════════════════════════════════════════════════════ */
.transfer-success {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 8px 0 24px;
}

.success-label {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text2);
  text-transform: uppercase;
  letter-spacing: 0.12em;
  margin-top: 6px;
}

.success-amount {
  font-family: 'Manrope', sans-serif;
  font-size: 2.5rem;
  font-weight: 800;
  color: var(--c-text);
  line-height: 1.1;
  letter-spacing: -0.02em;
  margin: 0;
}

.success-route {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text2);
  margin: 0;
}

/* ════════════════════════════════════════════════════════════
   Footer
   ════════════════════════════════════════════════════════════ */
.modal-footer { display: flex; align-items: center; padding: 16px 20px; padding-bottom: max(16px, var(--safe-bottom, 16px)); border-top: 1px solid var(--c-border); gap: 12px; }
.completion-actions { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
.completion-button { min-height: 48px; min-width: 0; padding: 12px 8px; border-radius: 14px; font: 600 15px/1.3 'Manrope', sans-serif; letter-spacing: 0; }
.completion-button :deep(.q-btn__content) { white-space: nowrap; }
.completion-button--done { background: #15de72; color: #092515; }
.completion-button--details { background: rgba(255,255,255,.07); color: var(--c-text); box-shadow: inset 0 0 0 1px var(--c-border); }
.theme-light .completion-button--done { background: var(--btn-neutral-bg); color: var(--btn-neutral-fg); }
.theme-light .completion-button--details { background: rgba(26,26,28,.05); }
.completion-button:focus-visible { outline: 2px solid var(--c-text); outline-offset: 3px; }
.completion-button:active { filter: brightness(.92); }
.btn-back { display: flex; align-items: center; gap: 4px; padding: 10px 16px; font-size: 15px; font-weight: 500; color: var(--c-text2); }
/* Primary CTA — tinted green, matches the Create Invoice / Continue
   pattern used across the app. */
.btn-main {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 12px 24px;
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.005em;
  background: rgba(21, 222, 114, 0.14) !important;
  color: #15DE72 !important;
  border-radius: 14px;
  box-shadow: inset 0 0 0 1px rgba(21, 222, 114, 0.22);
  transition: filter 0.18s ease, transform 0.18s cubic-bezier(0.4, 0, 0.2, 1);
}
.btn-main:hover:not(:disabled) { filter: brightness(1.06); }
.btn-main:active:not(:disabled) { transform: scale(0.98); filter: brightness(0.94); }
.btn-main:disabled { opacity: .45; cursor: not-allowed; }

/* ════════════════════════════════════════════════════════════
   Light mode — remap brand-green accents to the cream palette.
   Dark mode keeps the bright #15DE72 everywhere above; on cream
   the same hex reads as a loud neon, so we use the darker shade
   #059573 for decoration and flip the primary CTA to the neutral
   dark-pill language shared across the app (Create Invoice,
   Restore Spark Wallet, Add Contact, …).

   Only decorative greens are remapped — "success" greens on the
   transfer-complete ring and amount stay coloured because that
   state *is* the semantic confirmation; muting them to grey would
   erase the "done" feedback.
   ════════════════════════════════════════════════════════════ */
.body--light .header-icon { color: #059573; }

.body--light .step.active .step-dot { background: #059573; }
.body--light .step-line.active { background: #059573; }

.body--light .wallet-btn.selected { border-color: #059573; }
.body--light .wallet-bal { color: #059573; }

.body--light .direction-line { background: linear-gradient(to bottom, var(--c-bg3), #059573); }
.body--light .direction-icon {
  background: rgba(5, 149, 115, 0.08);
  border-color: rgba(5, 149, 115, 0.35);
  color: #059573;
}
.body--light .direction-line-bottom { background: linear-gradient(to bottom, #059573, var(--c-bg3)); }

.body--light .banner--info { background: rgba(5, 149, 115, 0.08); color: #059573; }

.body--light .route-arrow {
  background: rgba(5, 149, 115, 0.08);
  color: #059573;
}

.body--light .quick-chip--max {
  background: rgba(5, 149, 115, 0.08);
  color: #059573;
}
.body--light .quick-chip--max:hover { background: rgba(5, 149, 115, 0.16); }

.body--light .confirm-amount { color: var(--text-primary); }

.body--light .connector-line { background: linear-gradient(to right, var(--c-bg3), #059573); }
.body--light .connector-line:last-child { background: linear-gradient(to right, #059573, var(--c-bg3)); }
.body--light .connector-arrow {
  background: rgba(5, 149, 115, 0.08);
  border-color: rgba(5, 149, 115, 0.35);
  color: #059573;
}

/* Transfer-complete ring and amount stay coloured — this is the
   semantic "success" state, not decoration. Softened to the muted
   dark-green so it sits naturally on cream. */
/*
  Success amount now reads in the neutral primary-text colour like
  PaymentConfirmation's amount-value. Removed the previous green
  tint here — the SuccessCheckmark already carries the colour
  signal, so doubling up on the amount overwhelmed the layout.
*/
.body--light .check { color: #059573; }
.body--light .dot--ok { background: #059573; }
.body--light .picker-row.selected { background: rgba(5, 149, 115, 0.08); }

/* Primary CTA — neutral dark pill on cream, same as every other
   "Continue / Confirm / Done" button across the app. Overrides the
   base tinted-green via selector specificity (body--light + class)
   plus !important to beat the upstream !important. */
.body--light .btn-main {
  background: var(--btn-neutral-bg) !important;
  color: var(--btn-neutral-fg) !important;
  box-shadow: none !important;
}

/* ════════════════════════════════════════════════════════════
   Picker
   ════════════════════════════════════════════════════════════ */
.picker-card { width: 100%; max-width: 480px; border-radius: 24px 24px 0 0; background: var(--c-bg); padding-bottom: var(--safe-bottom, 0px); }
.picker-header { display: flex; align-items: center; justify-content: space-between; padding: 18px 20px; border-bottom: 1px solid var(--c-border); }
.picker-header h3 { margin: 0; font-size: 17px; font-weight: 600; color: var(--c-text); }
.picker-list { padding: 8px 12px 12px; max-height: 50vh; overflow-y: auto; }
.picker-row {
  width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px;
  background: transparent; border: none; border-radius: 12px; cursor: pointer; text-align: left;
  transition: background .15s;
}
.picker-row:hover { background: rgba(128,128,128,.06); }
.picker-row.selected { background: rgba(21,222,114,.1); }
/* Not choosable: the avatar and name step back, the reason stays readable. */
.picker-row.disabled { cursor: not-allowed; }
.picker-row.disabled:hover { background: transparent; }
.picker-row.disabled .avatar,
.picker-row.disabled .wallet-meta { opacity: .45; }
.picker-row.disabled .hint-text { color: var(--c-text2); }
.picker-row .wallet-meta { flex: 1; }
.check { color: #15DE72; }
.hint-text { font-size: 11px; color: var(--c-text3); }

/* ════════════════════════════════════════════════════════════
   Status Dot
   ════════════════════════════════════════════════════════════ */
.status-dot { width: 20px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.dot { width: 8px; height: 8px; border-radius: 50%; }
.dot--loading { background: var(--c-text3); animation: pulse 1s infinite; }
.dot--ok { background: #15DE72; }
.dot--warn { background: #f59e0b; }
.dot--error { background: #ef4444; }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
</style>
