<!--
  One Auto-Transfer rule: source and destination, trigger and amount, its
  switch, what it did lately, and removing it.

    - Waiting: a meter from what the wallet holds to the amount that starts
      a transfer, in the unit the rule was typed in (fiat when it was).
    - Needs attention: what happened and which actions are safe.
    - The switch acts at once; a pause the app made is explained under it.

  `?edit=1` opens the edit sheet (from Home's "Change Destination").
-->
<template>
  <q-page class="id-sub-page identity-surface" :class="$q.dark.isActive ? 'bg-dark' : 'bg-light'">
    <IdentityNav :back-to="$t('Auto-Transfer')" to="/auto-transfer">
      <template #actions>
        <button v-if="rule" type="button" class="at-nav-action" @click="editOpen = true">{{ $t('Edit') }}</button>
      </template>
    </IdentityNav>

    <div v-if="rule && wallet" class="id-sub-body">
      <div class="at-hero">
        <div class="at-account">
          <span class="at-hero-tile" aria-hidden="true"><WalletBrandMark :type="wallet.type" :size="20" color="currentColor" /></span>
          <small>{{ $t('From') }}</small>
          <strong>{{ wallet.name }}</strong>
        </div>
        <Icon icon="tabler:arrow-right" width="20" height="20" class="at-hero-arrow" />
        <component
          :is="rule.destination?.address ? 'button' : 'div'"
          :type="rule.destination?.address ? 'button' : null"
          class="at-account"
          @click="addressOpen = !!rule.destination?.address"
        >
          <span class="at-hero-tile" aria-hidden="true">
            <WalletBrandMark v-if="destinationWallet" :type="destinationWallet.type" :size="20" color="currentColor" />
            <PaymentMark v-else-if="rule.destination?.address" :address-type="rule.destination.kind" :address="rule.destination.address" :size="20" />
            <Icon v-else icon="tabler:wallet" width="20" height="20" />
          </span>
          <small>{{ $t('To') }}</small>
          <strong>{{ destinationName }}<Icon v-if="rule.destination?.address" icon="tabler:chevron-right" width="16" height="16" /></strong>
        </component>
      </div>
      <PaymentAddressSheet
        v-if="rule.destination?.address"
        v-model="addressOpen"
        :address="rule.destination?.address"
        :address-type="rule.destination.kind"
        :title="$t('Transfer destination')"
      />

      <dl class="at-card at-summary">
        <div><dt>{{ $t('When balance exceeds') }}</dt><dd>{{ threshold }}</dd></div>
        <div v-if="keep"><dt>{{ $t('Keep in {wallet}', { wallet: wallet.name }) }}</dt><dd>{{ keep }}</dd></div>
        <div><dt>{{ $t('Transfer') }}</dt><dd>{{ keep ? $t('Remaining balance') : $t('Everything') }}</dd></div>
      </dl>

      <section v-if="attention" class="at-card at-card--warn" role="status">
        <h2>{{ attention.title }}</h2>
        <p v-if="attention.text">{{ attention.text }}</p>
        <button v-if="attention.canRetry" type="button" class="btn-primary" :disabled="trying" @click="tryAgain">
          <q-spinner v-if="trying" size="18px" />
          <template v-else>{{ $t('Try again') }}</template>
        </button>
        <button v-if="attention.sendId" type="button" class="btn-primary" @click="showReceipt(attention.sendId)">{{ $t('View transfer') }}</button>
        <button v-else type="button" class="btn-ghost" @click="editOpen = true">{{ $t('Change Destination') }}</button>
      </section>

      <section v-else-if="rule.enabled && meter" class="at-card" :aria-label="$t('Progress')">
        <div class="at-balance">{{ $t('Current balance') }}</div>
        <div class="at-meter-figure">
          <strong>{{ meter.now }}</strong>
          <span>{{ $t('of {amount}', { amount: meter.target }) }}</span>
        </div>
        <div class="at-meter" role="progressbar" :aria-label="$t('Current balance')" :aria-valuenow="meter.percent" aria-valuemin="0" aria-valuemax="100">
          <i :style="{ width: `${meter.percent}%` }"></i>
        </div>
      </section>

      <IdentityGroup :footer="pausedFooter">
        <IdentityRow :label="$t('Auto-Transfer')" :interactive="false">
          <template #trailing>
            <q-toggle :model-value="rule.enabled" color="positive" :aria-label="$t('Auto-Transfer')" @update:model-value="setEnabled" />
          </template>
        </IdentityRow>
      </IdentityGroup>

      <IdentityGroup v-if="events.length" :title="$t('Recent')">
        <IdentityRow
          v-for="event in events"
          :key="event.key"
          :label="event.title"
          :interactive="!!(event.txId || event.sendId)"
          :chevron="!!(event.txId || event.sendId)"
          wrap
          @click="event.sendId ? showReceipt(event.sendId) : openTransaction(event.txId)"
        >
          <template #caption>{{ event.detail }}</template>
          <template #trailing><span v-if="event.value" class="at-event-value" :class="`at-tone-${event.tone}`">{{ event.value }}</span></template>
        </IdentityRow>
      </IdentityGroup>

      <IdentityGroup>
        <IdentityRow :label="$t('Remove Rule')" danger :chevron="false" class="at-remove" @click="confirmRemove" />
      </IdentityGroup>
    </div>

    <AutoTransferSheet v-if="rule" v-model="editOpen" :wallet-id="walletId" editing />
    <SettingsHubNav />
  </q-page>
</template>

<script>
import { Icon } from '@iconify/vue';
import IdentityNav from '../components/identity/IdentityNav.vue';
import IdentityGroup from '../components/identity/IdentityGroup.vue';
import IdentityRow from '../components/identity/IdentityRow.vue';
import SettingsHubNav from '../components/settings/SettingsHubNav.vue';
import WalletBrandMark from '../components/WalletBrandMark.vue';
import PaymentAddressSheet from '../components/PaymentAddressSheet.vue';
import PaymentMark from '../components/PaymentMark.vue';
import AutoTransferSheet from '../components/autoTransfer/AutoTransferSheet.vue';
import { useWalletStore } from '../stores/wallet';
import { useOpenSendsStore } from '../stores/openSends';
import { useAutoWithdrawStore } from '../stores/autoWithdraw';
import { DESTINATION_KIND, OUTCOME, amountSats } from '../utils/autoTransfer.js';
import { attentionCopy, destinationLabel, eventRow, formatRuleAmount, formatSats, pausedText } from '../utils/autoTransferCopy.js';

export default {
  name: 'AutoTransferRulePage',
  components: { Icon, IdentityNav, IdentityGroup, IdentityRow, SettingsHubNav, WalletBrandMark, AutoTransferSheet, PaymentAddressSheet, PaymentMark },
  setup() {
    return { walletStore: useWalletStore(), autoTransfer: useAutoWithdrawStore() };
  },
  data() {
    return { editOpen: false, trying: false, addressOpen: false };
  },
  computed: {
    walletId() {
      return String(this.$route.params.walletId || '');
    },
    rule() {
      return this.autoTransfer.getConfig(this.walletId);
    },
    wallet() {
      return this.walletStore.wallets.find((w) => w.id === this.walletId) || null;
    },
    ctx() {
      return { t: this.$t.bind(this), locale: this.$i18n.locale, bip177: this.walletStore.useBip177Format, wallets: this.walletStore.wallets };
    },
    destinationWallet() {
      const d = this.rule?.destination;
      return d?.kind === DESTINATION_KIND.WALLET ? this.walletStore.wallets.find((w) => w.id === d.walletId) || null : null;
    },
    destinationName() {
      return destinationLabel(this.rule?.destination, this.ctx) || this.$t('the destination');
    },
    threshold() {
      return formatRuleAmount(this.rule.threshold, this.ctx);
    },
    keep() {
      return formatRuleAmount(this.rule.keep, this.ctx);
    },
    balance() {
      return this.walletStore.getDisplayBalance(this.walletId)?.balance ?? 0;
    },
    attention() {
      return attentionCopy(this.rule, { walletName: this.wallet.name, balanceSats: this.balance }, this.ctx);
    },
    /** "184,250 of 500,000 sats", in fiat when the rule was set in fiat. */
    meter() {
      const rate = (currency) => Number(this.walletStore.exchangeRates?.[String(currency).toLowerCase()]) || 0;
      const target = amountSats(this.rule.threshold, rate);
      if (!target) return null;
      const percent = Math.min(100, Math.round((this.balance / target) * 100));
      if (this.rule.threshold.fiat != null) {
        const nowFiat = { fiat: (this.balance / 1e8) * rate(this.rule.threshold.currency), currency: this.rule.threshold.currency };
        return { now: formatRuleAmount(nowFiat, this.ctx), target: this.threshold, percent };
      }
      return { now: formatSats(this.balance, this.ctx), target: this.threshold, percent };
    },
    pausedFooter() {
      return pausedText(this.rule, this.ctx);
    },
    events() {
      const names = { wallet: this.wallet.name, destination: this.destinationName };
      return (this.rule.events || []).map((event, index) => ({
        key: `${event.at}-${index}`,
        sendId: event.outcome === OUTCOME.UNKNOWN ? event.sendId : null,
        txId: event.outcome === OUTCOME.SENT ? event.txId : null,
        ...eventRow(event, this.ctx, names),
      }));
    },
  },
  watch: {
    walletId() {
      this.addressOpen = false;
      this.editOpen = false;
    },
    rule: {
      immediate: true,
      handler(rule) {
        if (!rule) this.$router.replace('/auto-transfer');
      },
    },
  },
  async created() {
    if (this.$route.query.edit) {
      await this.$router.replace({ query: {} });
      this.editOpen = true;
    }
  },
  methods: {
    setEnabled(on) {
      this.autoTransfer.setEnabled(this.walletId, on, this.walletStore);
    },
    async tryAgain() {
      if (this.trying || !this.attention?.canRetry) return;
      this.trying = true;
      try {
        await this.autoTransfer.tryNow(this.walletId, this.walletStore);
      } finally {
        this.trying = false;
      }
    },
    showReceipt(id) {
      useOpenSendsStore().showReceipt(id);
    },
    openTransaction(txId) {
      if (txId) this.$router.push(`/transaction/${txId}?wallet=${encodeURIComponent(this.walletId)}`);
    },
    confirmRemove() {
      this.$q.dialog({
        title: this.$t('Remove this rule?'),
        cancel: { label: this.$t('Cancel'), flat: true, noCaps: true },
        ok: { label: this.$t('Remove'), color: 'negative', flat: true, noCaps: true },
        class: this.$q.dark.isActive ? 'card_dark_style' : 'card_light_style',
        dark: this.$q.dark.isActive,
      }).onOk(async () => {
        if (!await this.autoTransfer.removeConfig(this.walletId, this.walletStore)) return;
        this.$router.replace('/auto-transfer');
      });
    },
  },
};
</script>

<style scoped>
.at-nav-action {
  min-height: 44px;
  padding: 0 10px;
  border: 0;
  background: none;
  color: var(--brand-accent-text);
  font: 600 15px 'Manrope', sans-serif;
  cursor: pointer;
}
.at-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 30px minmax(0, 1fr);
  align-items: start;
  text-align: center;
  padding: 8px 0 20px;
}
.at-account {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-primary);
}
.at-account small { color: var(--text-secondary); font-size: .8125rem; margin-top: 6px; }
.at-account strong { display: flex; align-items: center; max-width: 100%; font-size: .9375rem; overflow-wrap: anywhere; }
button.at-account { cursor: pointer; }
button.at-account strong { color: var(--brand-accent-text); }
button.at-account:focus-visible { outline: 2px solid var(--brand-accent-text); border-radius: 12px; }
.at-hero-tile {
  width: 52px;
  height: 52px;
  border-radius: 15px;
  display: grid;
  place-items: center;
  background: var(--bg-input);
  border: 1px solid var(--border-card);
  color: var(--text-primary);
}
.at-hero-arrow { margin: 16px auto 0; color: var(--text-muted); }
.at-card.at-summary { margin: 0 0 12px; padding: 0 15px; }
.at-summary div {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: center;
  min-height: 50px;
  padding: 12px 0;
  font-size: .875rem;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.at-summary div + div { border-top: 1px solid var(--border-card); }
.at-summary dd {
  margin: 0 0 0 auto;
  font-size: .9375rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--text-primary);
}
.at-balance { font-size: .8125rem; color: var(--text-secondary); margin-bottom: 4px; }
.at-card {
  border: 1px solid var(--border-card);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  padding: 16px;
  margin-bottom: 4px;
}
.at-card h2 {
  margin: 0 0 4px;
  font: 750 17px/1.3 'Manrope', sans-serif;
  color: var(--text-primary);
}
.at-card p {
  margin: 0;
  font-size: 14.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.at-card--warn h2 { color: #8A5A00; }
body.body--dark .at-card--warn h2 { color: #F5C451; }
.at-meter-figure {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.at-meter-figure strong {
  font: 800 22px/1.2 'Manrope', sans-serif;
  letter-spacing: -0.03em;
  color: var(--text-primary);
}
.at-meter-figure span { font-size: 14px; color: var(--text-secondary); }
.at-meter {
  height: 6px;
  border-radius: 999px;
  background: var(--border-card);
  overflow: hidden;
  margin-top: 10px;
}
.at-meter i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--brand-accent);
  transition: width 0.4s ease;
}
.at-event-value { font-weight: 650; font-size: 14px; margin-left: 8px; }
.at-tone-good { color: var(--brand-accent-text); }
.at-tone-warn { color: #8A5A00; }
body.body--dark .at-tone-warn { color: #F5C451; }
.at-tone-muted { color: var(--text-secondary); }
.at-remove { justify-content: center; }
</style>
