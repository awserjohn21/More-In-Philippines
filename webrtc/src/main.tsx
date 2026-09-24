import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, CssBaseline } from '@mui/material'
import '@fontsource/cormorant-garamond/400.css'
import '@fontsource/cormorant-garamond/500.css'
import '@fontsource/cormorant-garamond/600.css'
import '@fontsource/libre-franklin/300.css'
import '@fontsource/libre-franklin/400.css'
import '@fontsource/libre-franklin/600.css'
import '@fontsource/dm-mono/400.css'
import '@fontsource/dm-mono/500.css'
import './index.css'
import Routes from './components/Routes/Routes.tsx'
import { AlertProvider } from './components/Utils/AlertContext.tsx'
import ErrorBoundary from './components/ErrorHandling/ErrorBoundary.tsx'
import EscalationWidget from './components/ErrorHandling/EscalationWidget.tsx'
import MlsPresence from './components/Chat/MlsPresence.tsx'
import { installGlobalErrorListeners } from './components/ErrorHandling/clientLogBuffer.ts'
import { installVdBridgeListener } from './components/Auth/vdBridge.ts'
import { lightTheme } from './theme'

installGlobalErrorListeners()
// A no-op unless this app is embedded in a frame, as it is in Vision
// Drafter's in-app browser. See vdBridge.ts.
installVdBridgeListener()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={lightTheme}>
      <CssBaseline />
      <AlertProvider>
        <ErrorBoundary>
          <Routes />
          <EscalationWidget />
          <MlsPresence />
        </ErrorBoundary>
      </AlertProvider>
    </ThemeProvider>
  </StrictMode>,
)
