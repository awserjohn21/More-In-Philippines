import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'bootstrap/dist/css/bootstrap.min.css';
import './index.css'
// import App from './App.tsx'
import Routes from './components/Routes/Routes.tsx'
import { AlertProvider } from './components/Utils/AlertContext.tsx'




/**
 * Application entry point.
 * 
 * Initializes the React application, sets up routing with `react-router-dom`,
 * and renders the root component within `React.StrictMode`.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AlertProvider>
      <Routes />
    </AlertProvider>
  </StrictMode>,
)
