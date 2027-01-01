/* @refresh reload */
import { render } from 'solid-js/web'
import './index.css'
import 'flag-icons/css/flag-icons.min.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { initTheme } from './lib/theme.ts'

initTheme()

const root = document.getElementById('root')

render(
  () => (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  ),
  root!,
)