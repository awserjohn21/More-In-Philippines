import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createTheme, ThemeProvider, CssBaseline } from '@mui/material'
import 'bootstrap/dist/css/bootstrap.min.css';
import './index.css'
import Routes from './components/Routes/Routes.tsx'
import { AlertProvider } from './components/Utils/AlertContext.tsx'
import ErrorBoundary from './components/ErrorHandling/ErrorBoundary.tsx'
import EscalationWidget from './components/ErrorHandling/EscalationWidget.tsx'
import { installGlobalErrorListeners } from './components/ErrorHandling/errorRingBuffer.ts'

installGlobalErrorListeners()

// Shadow scale: near-flat. Borders define surfaces; shadows only for
// floating layers (menus, dialogs, tooltips).
const none   = "none";
const ring   = "0 0 0 1px rgba(0,0,0,0.06)";
const low    = "0 1px 4px rgba(0,0,0,0.06), 0 0 0 1px rgba(0,0,0,0.04)";
const mid    = "0 4px 16px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)";
const high   = "0 8px 30px rgba(0,0,0,0.10), 0 0 0 1px rgba(0,0,0,0.04)";

const theme = createTheme({
  // ── Typography ──────────────────────────────────────────────────────────
  typography: {
    fontFamily: '"Inter", system-ui, Helvetica, Arial, sans-serif',
    h1: { fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 700 },
    h2: { fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 700 },
    h3: { fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 600 },
    h4: { fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 600 },
    h5: { fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 600 },
    h6: { fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 600 },
  },

  // ── Shape ───────────────────────────────────────────────────────────────
  // Vercel uses tight, almost-square radii (4–6px). MUI defaults to 4px
  // for most components which then compounds. Setting the base to 6px
  // produces clean, modern corners without being boxy.
  shape: {
    borderRadius: 6,
  },

  // ── Palette ─────────────────────────────────────────────────────────────
  // Keep semantic colors (success/warning/error) — they carry functional
  // meaning in the lawyer review workflow. Shift primary to a sharper blue.
  palette: {
    primary: {
      main: "#0070f3",      // Vercel signature blue
      dark: "#0060df",
      light: "#3291ff",
      contrastText: "#fff",
    },
    divider: "rgba(0,0,0,0.08)",
  },

  // ── Shadows ─────────────────────────────────────────────────────────────
  shadows: [
    none, ring, ring, low, low, low, low, low,
    mid,  mid,  mid,  mid,  mid,
    high, high, high, high, high, high, high, high, high, high, high, high,
  ],

  // ── Component overrides ─────────────────────────────────────────────────
  components: {

    // Buttons: flat by default, no elevation, tight radius
    MuiButton: {
      defaultProps: {
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          boxShadow: "none",
          "&:hover":        { boxShadow: "none" },
          "&:active":       { boxShadow: "none" },
          "&.Mui-focusVisible": { boxShadow: "none" },
        },
      },
    },

    // Cards: no shadow, 1px subtle border as the default surface signal
    MuiCard: {
      styleOverrides: {
        root: {
          boxShadow: "none",
          border: "1px solid rgba(0,0,0,0.08)",
        },
      },
    },

    // Paper: flat; floating layers (Menu, Autocomplete, Popover) get the
    // mid shadow via their own elevation (8) automatically.
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: "none",
        },
      },
    },

    // Chips: squared-off corners (Vercel status badges are square-ish)
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 4,
        },
      },
    },

    // LinearProgress: rounded ends to match the border radius system
    MuiLinearProgress: {
      styleOverrides: {
        root: {
          borderRadius: 4,
        },
      },
    },

    // Alert: tighter radius
    MuiAlert: {
      styleOverrides: {
        root: {
          borderRadius: 6,
        },
      },
    },

    // Tooltip: smaller, tighter
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          borderRadius: 4,
          fontSize: "0.72rem",
        },
      },
    },

    // Dialog: single clean shadow, subtle border
    MuiDialog: {
      styleOverrides: {
        paper: {
          boxShadow: "0 8px 30px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.06)",
        },
      },
    },

    // TextField: no inner shadow on autofill, consistent radius
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 6,
        },
      },
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AlertProvider>
        <ErrorBoundary>
          <Routes />
          <EscalationWidget />
        </ErrorBoundary>
      </AlertProvider>
    </ThemeProvider>
  </StrictMode>,
)
