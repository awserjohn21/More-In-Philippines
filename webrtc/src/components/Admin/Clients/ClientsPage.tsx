import { useEffect, useState } from "react";
import { Box, Chip, Container, Typography, CardContent, Skeleton } from "@mui/material";
import api from "../../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { AccentCard, InitialsAvatar } from "../../Utils/LawyerPrimitives";
import {
  summariseClients,
  byRecentActivity,
  type ClientSummary,
  type LawyerBooking,
} from "./clientRoster";

interface ClientRow extends ClientSummary {
  name: string;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmt = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : "—");

/** One derived fact about a client. Label above value, so the column reads as a table. */
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.disabled" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontSize: "0.65rem" }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 500 }}>{value}</Typography>
    </Box>
  );
}

/**
 * Roster of clients derived from real booking history (`/db_api/lawyer_bookings`).
 *
 * The consultation counts and dates below come from that same response — an earlier comment
 * here said they had no backing data source, but status, `attorney_confirmed` and both
 * timestamps were always in it and were simply discarded.
 *
 * The card previously ended in an "Open file" button whose only effect was an alert reading
 * "Opening file · <name>". It opened nothing, so it is gone rather than left to look live.
 */
export default function ClientsPage() {
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: bookings } = await api.get<LawyerBooking[]>("/db_api/lawyer_bookings");
        const summaries = summariseClients(bookings).sort(byRecentActivity);
        const resolved = await Promise.all(
          summaries.map(async (s) => {
            const meta = await fetchMetadata(convertToHex(s.npub) as string).catch(() => null) as
              { display_name?: string; name?: string } | null;
            return { ...s, name: meta?.display_name || meta?.name || s.npub };
          })
        );
        if (mounted) setClients(resolved);
      } catch (err) {
        console.warn("Could not fetch client roster", err);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const awaiting = clients.reduce((n, c) => n + c.awaitingConfirmation, 0);

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1100, py: { xs: 3, md: 4 } }}>
          <Typography variant="caption" color="text.secondary" sx={{ textTransform: "uppercase", letterSpacing: "0.18em" }}>
            Your Book of Business
          </Typography>
          <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2.3rem", mt: 0.5 }}>
            Clients
          </Typography>

          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mt: 3, mb: 2, flexWrap: "wrap" }}>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.5rem", fontWeight: 500 }}>
              Active matters
            </Typography>
            {awaiting > 0 && (
              <Chip
                size="small"
                color="warning"
                label={`${awaiting} awaiting your confirmation`}
              />
            )}
            <Box sx={{ flex: 1, height: "1px", bgcolor: "divider", minWidth: 24 }} />
            {!loading && <Typography variant="caption" color="text.disabled">{clients.length} clients</Typography>}
          </Box>

          {loading ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(300px, 100%),1fr))", gap: 2 }}>
              {[0, 1, 2].map((i) => <Skeleton key={i} variant="rectangular" height={160} sx={{ borderRadius: 1 }} />)}
            </Box>
          ) : clients.length === 0 ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              No clients yet — they'll appear here once someone books a consultation with you.
            </Typography>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(300px, 100%),1fr))", gap: 2 }}>
              {clients.map((c) => (
                <AccentCard key={c.clientId}>
                  <CardContent sx={{ display: "flex", flexDirection: "column", gap: 1.75, flex: 1 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                      <InitialsAvatar name={c.name} size={48} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography noWrap sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500 }}>
                          {c.name}
                        </Typography>
                        <Typography variant="caption" color="text.disabled">
                          Client since {fmt(c.since)}
                        </Typography>
                      </Box>
                    </Box>

                    {c.awaitingConfirmation > 0 && (
                      <Chip
                        size="small"
                        color="warning"
                        variant="outlined"
                        sx={{ alignSelf: "flex-start" }}
                        label={
                          c.awaitingConfirmation === 1
                            ? "1 booking awaiting confirmation"
                            : `${c.awaitingConfirmation} bookings awaiting confirmation`
                        }
                      />
                    )}

                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1.25, mt: "auto" }}>
                      <Stat label="Consults" value={String(c.consultations)} />
                      <Stat label="Last" value={fmt(c.lastConsultation)} />
                      <Stat label="Next" value={fmt(c.nextConsultation)} />
                    </Box>
                  </CardContent>
                </AccentCard>
              ))}
            </Box>
          )}
        </Container>
      </Box>
    </Box>
  );
}
