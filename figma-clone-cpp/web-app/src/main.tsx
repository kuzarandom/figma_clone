import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('root missing')
// StrictMode mounts twice and would create two WebGL2 contexts on one canvas.
createRoot(root).render(<App />)
