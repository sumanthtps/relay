import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Contain } from './Contain'
import './styles.css'
import './fields.css'
import './workspace.css'
import { api } from './store'

// "Hey Dia" used to be remembered by the old Dia page.
if (localStorage.getItem('dia:wake') === 'on') void api.call('diaSetPrefs', { wake: true }).then(() => localStorage.removeItem('dia:wake'), () => undefined)

createRoot(document.getElementById('root')!).render(<Contain name="Thunder"><App /></Contain>)
