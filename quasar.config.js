// Configuration for your app
// https://v2.quasar.dev/quasar-cli-vite/quasar-config-file

import { defineConfig } from '#q-app/wrappers'
import { createRequire } from 'node:module'

// The app's own version, exposed to runtime code as process.env.APP_VERSION.
// Used to key per-install memory to a build — e.g. the QR scanner engine
// choice (src/utils/scannerEngine.js) is re-evaluated after every update.
const { version: appVersion } = createRequire(import.meta.url)('./package.json')

export default defineConfig((ctx) => {
  return {
    // https://v2.quasar.dev/quasar-cli-vite/prefetch-feature
    // preFetch: true,

    // app boot file (/src/boot)
    // --> boot files are part of "main.js"
    // https://v2.quasar.dev/quasar-cli-vite/boot-files
    boot: [
      // 'theme' runs first so the persisted light/dark choice is applied
      // before any component renders — avoids a flash of the wrong theme.
      'theme',
      // 'launch' lets the launch frame and Android's splash go once the first
      // screen has painted, unless home takes the launch over itself.
      'launch',
      // 'support-log' starts the log a person can hand to support, early, so
      // what goes wrong in the boots below is already in it.
      'support-log',
      'axios',
      'i18n',
      'toasts',
      'iconify',
      'safe-area',
      // 'wallet-store' loads the saved wallets and settings before anything
      // reads them (the kiosk guard, screen privacy, the boot tasks below, the
      // first screen); until it has, the store refuses to save.
      'wallet-store',
      // 'support-log-wallets' adds the wallets' connections and the payments'
      // ends to the support log.
      'support-log-wallets',
      'kiosk',
      'kiosk-payments',
      // 'secure-screen' reconciles the Pinia screen-privacy field
      // with the native SharedPreferences value applied by
      // MainActivity.onCreate, and installs the router-meta
      // forceSecure override guard. Safe to load everywhere: on web
      // it returns at once.
      'secure-screen',
      // 'signer-approval' offers a remote signer's approval page as a toast.
      // Before the boots below, whose first requests may already need it.
      'signer-approval',
      // Durable profile recovery, username activation and publication.
      'profile-sync',
      // 'payment-address' gives every identity a payment address it did not
      // have to go and find: the first Spark wallet's Lightning address when
      // one exists, the Social Bucket (<npub>@npub.cash) otherwise, adopted
      // as the profile's lud16 and published. Without this a new user's
      // username resolves to a profile with nothing to pay. Best-effort and
      // idempotent. Profile synchronization publishes the resulting edits.
      'payment-address',
      // 'dm-inbox' runs the contact chat's lifecycle (docs/CONTACT_CHAT.md):
      // one runtime per identity, started once the app is unlocked, its key
      // wiped on lock and after ten minutes in the background. It reads the
      // identity and the profile address, so it comes after the two boots that
      // settle them. Does nothing on a kiosk device.
      'dm-inbox',
      // 'emergency-exit' resumes any exit in progress: chain checks and the
      // next package broadcasts, independent of Spark being reachable.
      'emergency-exit',
      // 'open-sends' finds out how a payment ended whose answer never came
      // (the app went to the background or was closed mid-send). It only
      // asks the wallets; it never sends.
      'open-sends',
      ctx.mode.capacitor ? 'deep-links' : '',
      ctx.mode.capacitor ? 'nfc' : '',
      ctx.dev ? 'audit' : ''
    ].filter(Boolean),

    // https://v2.quasar.dev/quasar-cli-vite/quasar-config-file#css
    css: [
      'app.css',
      // Shared chrome for the identity surface. Global rather than scoped per
      // page: eleven screens were repeating the same forty lines, and the one
      // that mattered most (the primary button) was invisible in dark mode.
      'identity.css'
    ],

    // https://github.com/quasarframework/quasar/tree/dev/extras
    extras: [
      // 'ionicons-v4',
      // 'mdi-v7',
      // 'fontawesome-v6',
      // 'eva-icons',
      // 'themify',
      // 'line-awesome',
      // 'roboto-font-latin-ext', // this or either 'roboto-font', NEVER both!

      'roboto-font', // optional, you are not bound to it
      'material-icons', // optional, you are not bound to it
    ],

    // Full list of options: https://v2.quasar.dev/quasar-cli-vite/quasar-config-file#build
    build: {
      target: {
        browser: [ 'es2022', 'firefox115', 'chrome115', 'safari14' ],
        node: 'node20'
      },

      vueRouterMode: 'hash', // available values: 'hash', 'history' - using hash for mobile compatibility
      // vueRouterBase,
      // vueDevtools,
      // vueOptionsAPI: false,

      // rebuildCache: true, // rebuilds Vite/linter/etc cache on startup

      // publicPath: '/',
      // analyze: true,
      env: {
        APP_VERSION: appVersion,
      },
      // rawDefine: {}
      // ignorePublicFolder: true,
      // minify: false,
      // polyfillModulePreload: true,
      // distDir

      extendViteConf (viteConf) {
        // Disable crossorigin attribute on script/link tags — can cause loading issues in Capacitor Android WebView
        viteConf.build = viteConf.build || {}
        viteConf.build.crossOriginLoading = false

        // The Breez SDK ships a WASM module loaded via its own storage-global
        // wrapper; Vite's dependency optimizer must not pre-bundle it or the
        // wasm URL resolution and IndexedDB globals break at runtime.
        viteConf.optimizeDeps = viteConf.optimizeDeps || {}
        viteConf.optimizeDeps.exclude = viteConf.optimizeDeps.exclude || []
        viteConf.optimizeDeps.exclude.push('@breeztech/breez-sdk-spark')

        // Every icon ships inside the app (boot/iconify.js). The offline build
        // of @iconify/vue has no code that downloads icons, so icons show
        // without internet and no import can bring the downloader back; it
        // would insert another server's markup into this page.
        // Quasar hands its aliases over as an object; the exact-match rule
        // needs Vite's list form.
        viteConf.resolve.alias = [
          { find: /^@iconify\/vue$/, replacement: '@iconify/vue/offline' },
          ...Object.entries(viteConf.resolve.alias).map(([find, replacement]) => ({ find, replacement }))
        ]

        // The Arkade SDK's descriptor dependency writes through a bare `global`
        // identifier. That used to be patched here with an optimizeDeps define
        // (global -> globalThis), which only ever covered the dev pre-bundle and
        // went silent when Vite 8 swapped esbuild for Rolldown. It is now a
        // classic <script> shim at the top of index.html, which no bundler
        // change can quietly drop — see the comment there.
      },
      // viteVuePluginOptions: {},

      // vitePlugins: [
      //   [ 'package-name', { ..pluginOptions.. }, { server: true, client: true } ]
      // ]
    },

    // Full list of options: https://v2.quasar.dev/quasar-cli-vite/quasar-config-file#devserver
    devServer: {
      // https: true,
      open: true, // opens browser window automatically
      // nadanada's API sends no CORS headers, so the browser blocks direct
      // calls. Proxy /nadanada-api -> the live API (server-to-server, no CORS)
      // for web dev. On native we hit the API directly via CapacitorHttp, so
      // this only matters for `quasar dev` and the web build.
      proxy: {
        '/nadanada-api': {
          target: 'https://nadanada.me/api/v2',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/nadanada-api/, '')
        }
      }
    },

    // https://v2.quasar.dev/quasar-cli-vite/quasar-config-file#framework
    framework: {
      config: {
        dark: false,
        // The app pads for the system bars itself (--safe-top / --safe-bottom
        // in app.css, env() on iOS). Since 2.32 Quasar's padding classes
        // (q-safe-area-padding on Android, q-ios-padding on iOS) replace
        // every bottom sheet's own bottom padding, and pad maximized dialogs
        // that already pad with --safe-top a second time (#452, #457). Both
        // platforms keep only the app's padding, as Safari and the PWA on
        // iPhone always have. Both are named so neither falls back to the
        // default.
        capacitor: {
          iosStatusBarPadding: false,
          androidStatusBarPadding: false,
        },
        notify: {
          position: 'bottom',
          timeout: 2500,
          textColor: 'white',
          progress: true,
        }
      },

      // iconSet: 'material-icons', // Quasar icon set
      // lang: 'en-US', // Quasar language pack

      // For special cases outside of where the auto-import strategy can have an impact
      // (like functional components as one of the examples),
      // you can manually specify Quasar components/directives to be available everywhere:
      //
      // components: [],
      // directives: [],

      // Quasar plugins
      plugins: [
        'Notify',
        'Dialog'
      ]
    },

    // animations: 'all', // --- includes all animations
    // https://v2.quasar.dev/options/animations
    animations: [],

    // https://v2.quasar.dev/quasar-cli-vite/quasar-config-file#sourcefiles
    // sourceFiles: {
    //   rootComponent: 'src/App.vue',
    //   router: 'src/router/index',
    //   store: 'src/store/index',
    //   pwaRegisterServiceWorker: 'src-pwa/register-service-worker',
    //   pwaServiceWorker: 'src-pwa/custom-service-worker',
    //   pwaManifestFile: 'src-pwa/manifest.json',
    //   electronMain: 'src-electron/electron-main',
    //   electronPreload: 'src-electron/electron-preload'
    //   bexManifestFile: 'src-bex/manifest.json
    // },

    // https://v2.quasar.dev/quasar-cli-vite/developing-ssr/configuring-ssr
    ssr: {
      prodPort: 3000, // The default port that the production server should use
                      // (gets superseded if process.env.PORT is specified at runtime)

      middlewares: [
        'render' // keep this as last one
      ],

      // extendPackageJson (json) {},
      // extendSSRWebserverConf (esbuildConf) {},

      // manualStoreSerialization: true,
      // manualStoreSsrContextInjection: true,
      // manualStoreHydration: true,
      // manualPostHydrationTrigger: true,

      pwa: true,
      // pwaOfflineHtmlFilename: 'offline.html', // do NOT use index.html as name!

      // pwaExtendGenerateSWOptions (cfg) {},
      // pwaExtendInjectManifestOptions (cfg) {}
    },

    // https://v2.quasar.dev/quasar-cli-vite/developing-pwa/configuring-pwa
    pwa: {
      // The worker is hand-authored source (src-pwa/custom-service-worker.js)
      // so its update lifecycle and caching strategies are reviewable code
      // instead of generated config. See that file for the reasoning.
      workboxMode: 'InjectManifest',
      // swFilename: 'sw.js',
      manifestFilename: 'manifest.json',
      extendPWACustomSWConf (esbuildConf) {
        // esbuild refuses to compile for Safari 14: WebKit destructuring bugs
        // make it a target that would need lowering, and esbuild has not
        // implemented that lowering ("Transforming destructuring ... is not
        // supported yet"). The Workbox modules the worker imports are full of
        // destructuring, so the worker build hard-fails. Safari 14 never ran
        // transpiled worker code anyway: the previously generated worker
        // shipped these same patterns as-is. Lift only the worker's floor to
        // Safari 15; the app bundle keeps the project-wide browser target.
        if (Array.isArray(esbuildConf.target)) {
          esbuildConf.target = esbuildConf.target.map(
            target => (target === 'safari14' ? 'safari15' : target),
          )
        }
      },
      extendInjectManifestOptions (cfg) {
        // Precache the app shell only: what the app needs to boot and render
        // offline. public/ also holds a large media library (store
        // screenshots, onboarding art, partner kits); precaching it made
        // every worker update a ~44 MB download that phones often never
        // finished, stranding them on stale builds. Those images now cache at
        // runtime as they are viewed (see the worker's image route).
        cfg.globPatterns = [
          'index.html',
          'assets/**',
          'fonts/**',
          'icons/**',
          'favicon/**',
          '*.svg',
          'manifest.json',
        ]
        // The ~12.5 MB Breez SDK wasm lives under assets/ and sits just under
        // the size cap below, so without this it would be precached and
        // pushed to every visitor at install time, wallet or no wallet. It is
        // cached on the first Spark connect instead (see the worker's
        // breez-wasm route), so only devices actually running a Spark wallet
        // pay for it once, and those stay offline-capable afterwards.
        cfg.globIgnores = [...(cfg.globIgnores || []), '**/breez_sdk_spark_wasm_bg*.wasm']
        // Everything in assets/ is content-hashed, so the URL itself is the
        // version; skip the revision query parameter on those fetches.
        cfg.dontCacheBustURLsMatching = /^assets\//
        // Workbox silently drops files over 2 MiB from the precache, which
        // left the largest (boot-critical) chunk as a mandatory network fetch
        // and blanked stale clients after every deploy. Raise the cap well
        // clear of the current worst case.
        cfg.maximumFileSizeToCacheInBytes = 12 * 1024 * 1024
      },
    },

    // Full list of options: https://v2.quasar.dev/quasar-cli-vite/developing-cordova-apps/configuring-cordova
    cordova: {
      // noIosLegacyBuildFlag: true, // uncomment only if you know what you are doing
    },

    // Full list of options: https://v2.quasar.dev/quasar-cli-vite/developing-capacitor-apps/configuring-capacitor
    capacitor: {
      hideSplashscreen: true
    },

    // Full list of options: https://v2.quasar.dev/quasar-cli-vite/developing-electron-apps/configuring-electron
    electron: {
      // extendElectronMainConf (esbuildConf) {},
      // extendElectronPreloadConf (esbuildConf) {},

      // extendPackageJson (json) {},

      // Electron preload scripts (if any) from /src-electron, WITHOUT file extension
      preloadScripts: [ 'electron-preload' ],

      // specify the debugging port to use for the Electron app when running in development mode
      inspectPort: 5858,

      bundler: 'packager', // 'packager' or 'builder'

      packager: {
        // https://github.com/electron-userland/electron-packager/blob/master/docs/api.md#options

        // OS X / Mac App Store
        // appBundleId: '',
        // appCategoryType: '',
        // osxSign: '',
        // protocol: 'myapp://path',

        // Windows only
        // win32metadata: { ... }
      },

      builder: {
        // https://www.electron.build/configuration/configuration

        appId: 'buho-app'
      }
    },

    // Full list of options: https://v2.quasar.dev/quasar-cli-vite/developing-browser-extensions/configuring-bex
    bex: {
      // extendBexScriptsConf (esbuildConf) {},
      // extendBexManifestJson (json) {},

      /**
       * The list of extra scripts (js/ts) not in your bex manifest that you want to
       * compile and use in your browser extension. Maybe dynamic use them?
       *
       * Each entry in the list should be a relative filename to /src-bex/
       *
       * @example [ 'my-script.ts', 'sub-folder/my-other-script.js' ]
       */
      extraScripts: []
    }
  }
})
