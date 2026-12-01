import { createApp } from 'vue'
import App from './App.vue'
import { initAppearance } from './appearance'
import { startEventFeed } from './events'
import { router } from './router'
import './styles.css'

void initAppearance()
startEventFeed()
createApp(App).use(router).mount('#app')
