import { useEffect, useState } from "react";
import { Box, Container, Typography, CardContent, Button, Skeleton } from "@mui/material";
import api from "../../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { showAlert } from "../../Utils/AlertContext";
import LawyerTopBar from "../LawyerTopBar";
import { AccentCard, InitialsAvatar } from "../../Utils/LawyerPrimitives";

interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
}

interface ClientRoster {
  clientId: number;
  npub: string;
  name: string;
}

/**
 * Roster of clients derived from real booking history (grouped by client_id
 * from /db_api/lawyer_bookings). Per the brief's §0 rule, city/since/consults
 * counts have no backing data source yet — the whole footer stat row is
 * dropped rather than rendered empty.
 */
export default function ClientsPage() {
  const [clients, setClients] = useState<ClientRoster[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: bookings } = await api.get<LawyerBooking[]>("/db_api/lawyer_bookings");
        const byId = new Map<number, string>();
        for (const b of bookings) {
          if (b.client_id != null && b.client_npub && !byId.has(b.client_id)) {
            byId.set(b.client_id, b.client_npub);
          }
        }
        const resolved = await Promise.all(
          Array.from(byId.entries()).map(async ([clientId, npub]) => {
            const meta = await fetchMetadata(convertToHex(npub) as string).catch(() => null) as
              { display_name?: string; name?: string } | null;
            return { clientId, npub, name: meta?.display_name || meta?.name || npub };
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

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <LawyerTopBar activeTab="clients" />
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1100, py: { xs: 3, md: 4 } }}>
          <Typography variant="caption" color="text.secondary" sx={{ textTransform: "uppercase", letterSpacing: "0.18em" }}>
            Your Book of Business
          </Typography>
          <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2.3rem", mt: 0.5 }}>
            Clients
          </Typography>

          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mt: 3, mb: 2 }}>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.5rem", fontWeight: 500 }}>
              Active matters
            </Typography>
            <Box sx={{ flex: 1, height: "1px", bgcolor: "divider" }} />
            {!loading && <Typography variant="caption" color="text.disabled">{clients.length} clients</Typography>}
          </Box>

          {loading ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px,1fr))", gap: 2 }}>
              {[0, 1, 2].map((i) => <Skeleton key={i} variant="rectangular" height={140} sx={{ borderRadius: 1 }} />)}
            </Box>
          ) : clients.length === 0 ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              No clients yet — they'll appear here once someone books a consultation with you.
            </Typography>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px,1fr))", gap: 2 }}>
              {clients.map((c) => (
                <AccentCard key={c.clientId}>
                  <CardContent sx={{ display: "flex", flexDirection: "column", gap: 1.75, flex: 1 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                      <InitialsAvatar name={c.name} size={48} />
                      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500 }}>
                        {c.name}
                      </Typography>
                    </Box>
                    <Button
                      size="small"
                      variant="outlined"
                      sx={{ mt: "auto" }}
                      onClick={() => showAlert(`Opening file · ${c.name}`, "info")}
                    >
                      Open file
                    </Button>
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
