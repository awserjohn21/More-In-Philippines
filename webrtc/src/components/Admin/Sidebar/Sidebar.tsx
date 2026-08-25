import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Typography,
} from "@mui/material";
import api from "../../Utils/apiClient";

import { useQuillState } from "../../States/QuillStates";

interface TicketDoc {
  id: number;
  ticket_number: number | null;
  name: string | null;
  description: string | null;
  docs: string | null;
  created_at: string | null;
}

/**
 * The lawyer's case-document picker inside a session. Lists their own tickets
 * (`GET /db_api/data` → `tickets WHERE lawyer_id = claims.user_id`) and loads a
 * ticket's stored HTML into the shared Quill editor.
 *
 * Renders as a plain list: it lives in the room panel's Docs tab, which owns the
 * surrounding chrome. It previously carried its own header button and Drawer.
 *
 * NOTE: selecting a document is **destructive and shared** — `QuillEditor`
 * deletes the entire `Y.Text` before applying the new delta, so it replaces
 * whatever is in the editor for every participant. Hence the confirm step.
 */
const AdminSidebar = () => {
  const [data, setData] = useState<TicketDoc[] | null>(null);
  const [pendingDoc, setPendingDoc] = useState<TicketDoc | null>(null);

  /** Sets the selected Quill document in global state. */
  const handleSelectDoc = (docs: string) => {
    useQuillState.getState().setSelectedQuill(docs);
    setPendingDoc(null);
  };

  /**
   * Fetches document list from API on mount. This sidebar is embedded inside a live
   * video session (SessionPage), not a standalone admin page — a fetch failure here
   * (e.g. the access token not having refreshed yet right after a page reload) must
   * never navigate the admin away from an active session, so we just leave the
   * document list empty and let the sidebar render without it.
   */
  useEffect(() => {
    const fetchData = async () => {
      try {
        const data_result = await api.get(`/db_api/data`);
        setData(data_result.data);
      } catch (error) {
          console.error("AdminSidebar: failed to load documents", error);
      }
    };
    fetchData();
    // Runs once on mount, as before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
        Case documents{data ? ` · ${data.length}` : ""}
      </Typography>

      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
        Loading one replaces the shared document for everyone in this session.
      </Typography>

      {data !== null && data.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No case documents yet.
        </Typography>
      )}

      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
        {data?.map((item) => {
          const isPending = pendingDoc?.id === item.id;
          return (
            <Card key={item.id} variant="outlined">
              <CardActionArea
                onClick={() => setPendingDoc(isPending ? null : item)}
                disabled={!item.docs}
              >
                <CardContent>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    {item.name || `Ticket ${item.ticket_number ?? item.id}`}
                  </Typography>
                  {item.description && (
                    <Typography variant="body2" color="text.secondary">
                      {item.description}
                    </Typography>
                  )}
                  <Typography variant="caption" color="text.disabled">
                    {[item.ticket_number ? `#${item.ticket_number}` : null, item.created_at]
                      .filter(Boolean)
                      .join(" · ")}
                  </Typography>
                </CardContent>
              </CardActionArea>

              {isPending && item.docs && (
                <Box sx={{ display: "flex", gap: 1, px: 2, pb: 2 }}>
                  <Button
                    size="small"
                    variant="contained"
                    onClick={() => handleSelectDoc(item.docs as string)}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                  >
                    Replace document
                  </Button>
                  <Button
                    size="small"
                    onClick={() => setPendingDoc(null)}
                    sx={{ textTransform: "none" }}
                  >
                    Cancel
                  </Button>
                </Box>
              )}
            </Card>
          );
        })}
      </Box>
    </Box>
  );
};

export default AdminSidebar;
