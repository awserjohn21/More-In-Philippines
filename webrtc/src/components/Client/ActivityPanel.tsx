// The Activity list inside the bell menu, shared by the client, Host and lawyer bells. It shows
// each update with a coloured icon, its time, a dot while it is unread, a day heading, and a
// small link saying where a click goes, plus Mark all as read when the list can be marked read,
// and a × per update with Clear updates where updates can be removed. This runs when the user
// opens the bell; they would report missing times, no sign of what is new, a link under an
// update that does nothing, a Mark all button that does not clear it, or a × that opens it.

import type { ReactNode } from 'react';
import { Box, Button, IconButton, List, ListItem, ListItemButton, Typography } from '@mui/material';
import type { SvgIconComponent } from '@mui/icons-material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CloseIcon from '@mui/icons-material/Close';
import { NotificationTone, formatNotificationTime, groupByDay } from './notificationPresentation';

export interface ActivityRowModel {
  key: string | number;
  title: string;
  /** A string renders as the standard grey caption; a node renders as given. */
  body: ReactNode;
  at: string | Date | null;
  tone: NotificationTone;
  Icon: SvgIconComponent;
  unread: boolean;
  /** Text of the link under the row, or null for a row whose click goes nowhere. */
  action: string | null;
  onClick: () => void;
  /** Shows a × that removes the row without opening it; omitted for a row that is not deletable. */
  onDismiss?: () => void;
}

interface ActivityPanelProps {
  rows: ActivityRowModel[];
  /** Menu width in px; the client bar is wider than the Host shell's. */
  width: number;
  /** Omitted for a list with no read state (the lawyer's to-do list), which hides the button. */
  onMarkAllRead?: () => void;
  /** Removes every row that has a ×. Named apart from Mark all as read: these rows leave the list. */
  onDismissAll?: () => void;
  emptyText: string;
}

export default function ActivityPanel({ rows, width, onMarkAllRead, onDismissAll, emptyText }: ActivityPanelProps) {
  const groups = groupByDay(rows, (r) => r.at);
  const showMarkAll = Boolean(onMarkAllRead) && rows.some((r) => r.unread);
  const showClear = Boolean(onDismissAll) && rows.some((r) => r.onDismiss);

  return (
    // Tall enough to read as a list of updates rather than a small box, but never taller than
    // the window, or its lower rows could not be scrolled to.
    <Box sx={{ width, maxWidth: '100vw', maxHeight: 'min(640px, calc(100vh - 96px))', display: 'flex', flexDirection: 'column' }}>
      <Box
        sx={{
          px: 2,
          py: 1.5,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          borderBottom: '1px solid',
          borderColor: 'divider',
          flexShrink: 0,
        }}
      >
        <Typography variant="h6" sx={{ fontWeight: 500, flex: 1 }}>Activity</Typography>
        {showMarkAll ? (
          <Button size="small" onClick={onMarkAllRead} sx={{ textTransform: 'none', fontWeight: 600, whiteSpace: 'nowrap' }}>
            Mark all as read
          </Button>
        ) : null}
        {showClear ? (
          <Button size="small" onClick={onDismissAll} sx={{ textTransform: 'none', fontWeight: 600, whiteSpace: 'nowrap' }}>
            Clear updates
          </Button>
        ) : null}
      </Box>

      <Box sx={{ overflowY: 'auto', overflowX: 'hidden', flex: 1 }}>
        {rows.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <Typography variant="caption" color="text.secondary">{emptyText}</Typography>
          </Box>
        ) : (
          groups.map(({ group, items }) => (
            <Box key={group}>
              <Typography
                variant="overline"
                component="div"
                sx={{
                  position: 'sticky',
                  top: 0,
                  zIndex: 1,
                  px: 2,
                  pt: 1,
                  pb: 0.5,
                  lineHeight: 1.6,
                  bgcolor: 'background.paper',
                  color: 'text.disabled',
                  fontWeight: 700,
                  borderBottom: '1px solid',
                  borderColor: 'divider',
                }}
              >
                {group}
              </Typography>
              <List disablePadding>
                {items.map((row) => (
                  <ActivityRow key={row.key} row={row} />
                ))}
              </List>
            </Box>
          ))
        )}
      </Box>
    </Box>
  );
}

function ActivityRow({ row }: { row: ActivityRowModel }) {
  const { Icon, tone, unread, action, onDismiss } = row;

  const content = (
    <ListItemButton
      onClick={row.onClick}
      sx={{
        pl: 2,
        // Room for the × beside the time, which would otherwise sit under it.
        pr: onDismiss ? 6 : 2,
        py: 2,
        gap: 1.5,
        alignItems: 'flex-start',
        borderBottom: '1px solid',
        borderColor: 'divider',
        bgcolor: unread ? 'action.hover' : 'transparent',
        '&:hover .activity-action-arrow': { transform: 'translateX(2px)' },
      }}
    >
      <Box
        sx={{
          width: 34,
          height: 34,
          flexShrink: 0,
          borderRadius: '9px',
          display: 'grid',
          placeItems: 'center',
          bgcolor: `${tone}.light`,
          color: `${tone}.main`,
        }}
      >
        <Icon sx={{ fontSize: 18 }} />
      </Box>

      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
          <Typography
            variant="body2"
            sx={{ flex: 1, minWidth: 0, fontWeight: unread ? 700 : 600, overflowWrap: 'anywhere' }}
          >
            {row.title}
          </Typography>
          <Typography
            variant="caption"
            color="text.disabled"
            sx={{ fontFamily: '"DM Mono", ui-monospace, monospace', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
          >
            {formatNotificationTime(row.at)}
          </Typography>
          {unread ? (
            <Box
              component="span"
              role="img"
              aria-label="Unread"
              sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'info.main', flexShrink: 0, alignSelf: 'center' }}
            />
          ) : null}
        </Box>

        {typeof row.body === 'string' ? (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
            {row.body}
          </Typography>
        ) : (
          row.body
        )}

        {action ? (
          // Text, not a button: the whole row is the click target, and a button inside a
          // button is invalid HTML that screen readers announce twice.
          <Typography
            component="span"
            variant="body2"
            sx={{ mt: 1.25, display: 'flex', width: 'fit-content', alignItems: 'center', gap: 0.5, color: 'primary.main', fontWeight: 600, whiteSpace: 'nowrap' }}
          >
            {action}
            <ArrowForwardIcon
              className="activity-action-arrow"
              sx={{ fontSize: 14, flexShrink: 0, transition: 'transform .15s' }}
            />
          </Typography>
        ) : null}
      </Box>
    </ListItemButton>
  );

  if (!onDismiss) return content;

  // The × is a sibling of the row button, never inside it: a button within a button is
  // invalid HTML and clicking it would also open the row.
  return (
    <ListItem
      disablePadding
      secondaryAction={
        <IconButton size="small" edge="end" aria-label={`Dismiss ${row.title}`} onClick={onDismiss}>
          <CloseIcon fontSize="small" />
        </IconButton>
      }
      sx={{ '& .MuiListItemSecondaryAction-root': { top: 14, transform: 'none' } }}
    >
      {content}
    </ListItem>
  );
}
