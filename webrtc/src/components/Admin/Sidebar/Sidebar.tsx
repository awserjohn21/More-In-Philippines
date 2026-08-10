import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Drawer,
  IconButton,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import { useNavigate } from "react-router-dom";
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
 * Migrated from react-bootstrap (`Offcanvas`/`Card`) to MUI per the plan's
 * Bootstrap phase-out — this was the conference room's last react-bootstrap
 * consumer. Behaviour is unchanged: same endpoint, same auth-error redirect,
 * same `setSelectedQuill` on click.
 *
 * NOTE: selecting a document is **destructive and shared** — `QuillEditor`
 * deletes the entire `Y.Text` before applying the new delta, so it replaces
 * whatever is in the editor for every participant. The confirm step below is
 * new; previously a single click wiped the room's document with no prompt.
 */
const AdminSidebar = () => {
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const [data, setData] = useState<TicketDoc[] | null>(null);
  const [pendingDoc, setPendingDoc] = useState<TicketDoc | null>(null);

  const toggleSidebar = () => setShow((v) => !v);

  /** Sets the selected Quill document in global state and closes the drawer. */
  const handleSelectDoc = (docs: string) => {
    useQuillState.getState().setSelectedQuill(docs);
    setPendingDoc(null);
    setShow(false);
  };

  /** Fetches document list from API on mount; redirects to /admin on auth error. */
  useEffect(() => {
    const fetchData = async () => {
      try {
        const data_result = await api.get(`/db_api/data`);
        setData(data_result.data);
      } catch (error) {
        console.error("Not Authenticated", error);
        navigate("/admin");
      }
    };
    fetchData();
    // navigate is stable; this must run once on mount as before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        onClick={toggleSidebar}
        startIcon={<DescriptionOutlinedIcon />}
        sx={{ textTransform: "none", flexShrink: 0 }}
      >
        Documents
      </Button>

      <Drawer
        anchor="right"
        open={show}
        onClose={toggleSidebar}
        // Non-modal, matching the Offcanvas's `backdrop={false} scroll` behaviour:
        // the lawyer can keep using the room while the picker is open.
        hideBackdrop
        ModalProps={{ keepMounted: true }}
        slotProps={{ paper: { sx: { width: { xs: "100%", sm: 380 }, p: 2 } } }}
      >
        <Box sx={{ display: "flex", alignItems: "center", mb: 2 }}>
          <Typography variant="h6" sx={{ fontWeight: 600, flex: 1 }}>
            Case documents
          </Typography>
          <IconButton onClick={toggleSidebar} aria-label="Close">
            <CloseIcon />
          </IconButton>
        </Box>

        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Loading one replaces the shared document for everyone in this session.
        </Typography>

        {data !== null && data.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No case documents yet.
          </Typography>
        )}

        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, overflowY: "auto" }}>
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
      </Drawer>
    </>
  );
};

export default AdminSidebar;
