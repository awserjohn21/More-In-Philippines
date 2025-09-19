import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'bootstrap/dist/css/bootstrap.min.css';
import './index.css'
// import App from './App.tsx'
import Routes from './components/Routes/Routes.tsx'
import GenerateKey from './components/Admin/Auth/testgenerate.tsx';


createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Routes />
    {/* <GenerateKey /> */}
  </StrictMode>,
)
