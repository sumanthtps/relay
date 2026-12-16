import { createRoot } from 'react-dom/client'
import { DiaPanel } from './Desktop'
import { App } from './App'
import './styles.css'
import './workspace.css'

createRoot(document.getElementById('root')!).render(location.hash === '#dia-live' ? <DiaPanel /> : <App />)
