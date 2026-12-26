import './assets/main.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import App from './App.vue'
import router from './router'

const app = createApp(App)
app.use(createPinia())
// Offline desktop app over local Electron IPC (ADR-0002): never pause/queue
// queries or mutations when the OS reports offline, and never replay stale
// paused writes concurrently when Wi-Fi reconnects.
app.use(VueQueryPlugin, {
  queryClientConfig: {
    defaultOptions: {
      queries: { networkMode: 'always' },
      mutations: { networkMode: 'always' }
    }
  }
})
app.use(router)
app.mount('#app')
