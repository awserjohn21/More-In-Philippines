// The menu under the top-bar name or avatar shows who is signed in, with Profile, Privacy Notice
// and Logout. If copying the key fails, an alert says so. This runs when the user opens the
// account menu; they would report it covering the button, not showing which account is active,
// or Logout being easy to hit by mistake.
import { useNavigate } from 'react-router-dom';
import { Box, Divider, IconButton, ListItemIcon, MenuItem, MenuList, Popover, Typography } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import PrivacyTipOutlinedIcon from '@mui/icons-material/PrivacyTipOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import { CHAT_TRANSPORT } from '../../config/api';
import { InitialsAvatar } from '../Utils/LawyerPrimitives';
import VerifiedBadge from '../Utils/VerifiedBadge';
import { showAlert } from '../Utils/AlertContext';
import { shortNpub } from '../Utils/npubDisplay';

// Same condition as `confirmLogoutClearsChat`, so the hint shows exactly when the dialog will.
// It lives here rather than in `chatLogoutGuard`: five test files mock that module with a
// factory that exports only the guard, so a second export there would be undefined in them.
export function logoutHint(transport: typeof CHAT_TRANSPORT = CHAT_TRANSPORT): string | null {
  return transport === 'mls' ? 'Removes chat history from this device' : null;
}

// A bright red per mode, chosen by dev7 over the theme's brick reds. No one red clears 4.5:1 on
// both papers (white and #1B2328), hence two. Not error.light: in this theme it is a 16% tint for
// backgrounds, and Logout drawn in it vanished (1.2:1).
const LOGOUT_RED = { light: '#D32F2F', dark: '#FF5252' } as const;
export const logoutColor = (theme: Theme) => LOGOUT_RED[theme.palette.mode];

export function AccountIdentity({
  name,
  roleLabel,
  npub,
  verified,
  picture,
}: {
  name: string;
  roleLabel: string;
  npub: string | null;
  verified?: boolean;
  picture?: string | null;
}) {
  const copyKey = async () => {
    if (!npub) return;
    try {
      await navigator.clipboard.writeText(npub);
      showAlert('Public key copied', 'success');
    } catch {
      showAlert("Couldn't copy your public key. It is also on your Profile page.", 'danger');
    }
  };

  const avatar = <InitialsAvatar name={name} size={40} src={picture ?? undefined} />;

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.5, minWidth: 0 }}>
      {verified === undefined ? avatar : <VerifiedBadge verified={verified} avatarSize={40}>{avatar}</VerifiedBadge>}
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap title={name} sx={{ fontWeight: 600 }}>
          {name}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" noWrap>
            {npub ? `${roleLabel} · ${shortNpub(npub)}` : roleLabel}
          </Typography>
          {npub && (
            // Negative margin keeps the larger touch target from making the row taller.
            <IconButton size="small" aria-label="Copy public key" onClick={copyKey} sx={{ p: 1, m: -0.5 }}>
              <ContentCopyRoundedIcon sx={{ fontSize: 14 }} />
            </IconButton>
          )}
        </Box>
      </Box>
    </Box>
  );
}

export default function AccountMenu({
  id,
  anchorEl,
  onClose,
  name,
  roleLabel,
  npub,
  verified,
  picture,
  profilePath,
  onLogout,
}: {
  id: string;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  name: string;
  roleLabel: string;
  npub: string | null;
  verified?: boolean;
  picture?: string | null;
  profilePath: string;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const hint = logoutHint();
  const hintId = `${id}-logout-hint`;
  const go = (path: string) => () => {
    onClose();
    navigate(path);
  };

  return (
    <Popover
      open={Boolean(anchorEl)}
      anchorEl={anchorEl}
      onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      // MUI's own Menu opens on top of its trigger, which hid the button the user just pressed.
      slotProps={{ paper: { sx: { mt: 1, minWidth: 280, maxWidth: 'calc(100vw - 16px)' } } }}
    >
      {/* Outside the MenuList so role="menu" holds only menu items and arrow keys skip it. */}
      <AccountIdentity name={name} roleLabel={roleLabel} npub={npub} verified={verified} picture={picture} />
      <Divider />
      <MenuList id={id} autoFocusItem={Boolean(anchorEl)} sx={{ py: 0.5 }}>
        <MenuItem onClick={go(profilePath)} sx={{ minHeight: 44, gap: 0.5 }}>
          <ListItemIcon><PersonOutlineIcon fontSize="small" /></ListItemIcon>
          Profile
        </MenuItem>
        <MenuItem onClick={go('/privacy')} sx={{ minHeight: 44, gap: 0.5 }}>
          <ListItemIcon><PrivacyTipOutlinedIcon fontSize="small" /></ListItemIcon>
          Privacy Notice
        </MenuItem>
        <Divider component="li" />
        <MenuItem
          aria-label="Logout"
          aria-describedby={hint ? hintId : undefined}
          onClick={() => {
            onClose();
            onLogout();
          }}
          sx={{ minHeight: 44, gap: 0.5, color: logoutColor, '& .MuiListItemIcon-root': { color: 'inherit' } }}
        >
          <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
          <Box>
            <Typography variant="body1" sx={{ fontWeight: 600, lineHeight: 1.4 }}>Logout</Typography>
            {hint && (
              <Typography id={hintId} variant="caption" color="text.secondary" sx={{ display: 'block', whiteSpace: 'normal' }}>
                {hint}
              </Typography>
            )}
          </Box>
        </MenuItem>
      </MenuList>
    </Popover>
  );
}
