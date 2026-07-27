import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createTheme, ThemeProvider, CssBaseline } from '@mui/material'
import { Shadows, alpha, Theme } from '@mui/material/styles'
import '@fontsource/cormorant-garamond/400.css'
import '@fontsource/cormorant-garamond/500.css'
import '@fontsource/cormorant-garamond/600.css'
import '@fontsource/libre-franklin/300.css'
import '@fontsource/libre-franklin/400.css'
import '@fontsource/libre-franklin/600.css'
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

const customShadows : Shadows = [
  none, ring, ring , low, low, low, low, low,
  mid, mid, mid, mid, mid,
  high, high, high, high, high, high, high, high, high, high, high, high,
];

declare module '@mui/material/styles' {
  interface Palette {
    practiceAreas: {
      corporate: string;
      litigation: string;
      family: string;
      realEstate: string;
      labor: string;
      immigration: string;
      criminal: string;
    };
  }
  interface PaletteOptions {
    practiceAreas?: {
      corporate: string;
      litigation: string;
      family: string;
      realEstate: string;
      labor: string;
      immigration: string;
      criminal: string;
    };
  }
}

const theme = createTheme({
  // ── Typography ──────────────────────────────────────────────────────────
  typography: {
    fontFamily: '"Libre Franklin", system-ui, Helvetica, Arial, sans-serif',
    h1: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 600 },
    h2: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 600 },
    h3: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 600 },
    h4: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 500 },
    h5: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 500 },
    h6: { fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 500 },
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
      main: "#8C5C46",      // Vercel signature blue
      dark: "#6E4636",
      light: "rgba(140, 92, 70, 0.12)",
      contrastText: "#FFFFFF",
    },
    divider: "rgba(16, 45, 55, 0.08)",
    background: {
      default: '#F7EDE4', // Parchment Color
      paper: '#FFFFFF',   // White Paper  
    },
    text: {
      primary: "#102D37", // Teal ink
      secondary: "#55707A", // Light Teal
      disabled: "rgba(16, 45, 55, 0.5)", // Muted    
    },
    success: {
      main: "#3E7D62", // Dark Green
      dark: "#2d5f4a", // Darker Green
      light: 'rgba(62, 125, 98, 0.12)', // Light Green
      contrastText: "#FFFFFF", // White
    },
    warning: {
      main: "#B5872B", // Orange
      dark: "#8a6620", // Darker Orange
      light: "rgba(181, 135, 43, 0.12)", // Light Orange
      contrastText: "#FFFFFF", // White
    },
    error: {
      main: "#B0472F", // Red
      dark: "#853624", // Darker Red
      light: "rgba(176, 71, 47, 0.12)", // Light Red
      contrastText: "#FFFFFF", // White
    },
    info: {
      main: "#2A6E8C", // Blue
      dark: "#1f526a", // Darker Blue
      light: "rgba(42, 110, 140, 0.12)", // Light Blue
      contrastText: "#FFFFFF", // White
    },
        practiceAreas: {
      corporate: "#8C5C46", // Brown
      litigation: "#17414F", // Dark Teal
      family: "#3E7D62", // Green
      realEstate: "#2A6E8C", // Blue
      labor: "#B5872B", // Orange
      immigration: "#A9822F", // Tan
      criminal: "#B0472F", // Red
    },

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

    // Alert: tighter radius. Text/background colors are also overridden here —
    // MUI's default "standard" variant derives both from `palette[severity].light`,
    // but this theme's `.light` values are pre-mixed low-alpha rgba (meant for
    // translucent tints elsewhere, e.g. video call button highlights over a dark
    // background), so MUI's derived text color inherits that same ~12% alpha and
    // renders as near-invisible. Deriving from the opaque `.main`/`.dark` values
    // instead keeps this Alert-only, without touching `.light` for its other uses.
    MuiAlert: {
      styleOverrides: {
        root: ({ ownerState, theme }: { ownerState: { variant?: string; color?: string; severity?: string }; theme: Theme }) => {
          const severity = (ownerState.color || ownerState.severity) as keyof Theme['palette'] | undefined;
          const paletteColor = severity && theme.palette[severity];
          if (ownerState.variant === 'standard' && paletteColor && typeof paletteColor === 'object' && 'main' in paletteColor) {
            return {
              borderRadius: 6,
              color: (paletteColor as { dark: string }).dark,
              backgroundColor: alpha((paletteColor as { main: string }).main, 0.08),
            };
          }
          return { borderRadius: 6 };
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
