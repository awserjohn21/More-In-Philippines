import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Box, Typography, Button, Stack, Chip, LinearProgress,
  Card, CardContent, Divider, TextField, Alert,
  Grid, Dialog, DialogContent, IconButton, Slider, Skeleton,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DescriptionIcon from "@mui/icons-material/Description";
import CloseIcon from "@mui/icons-material/Close";
import ZoomInIcon from "@mui/icons-material/ZoomIn";
import ZoomOutIcon from "@mui/icons-material/ZoomOut";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

interface ScreeningDetail {
  id: number;
  client_id: number;
  lawyer_id: number;
  certificate_url: string | null;
  status: string;
  reviewer_notes: string | null;
  created_at: string | null;
  updated_at: string | null;
  classification_label: string | null;
  classification_confidence: number | null;
  processing_state: string | null;
}

function statusChip(status: string) {
  const map: Record<string, { label: string; color: "warning" | "success" | "error" | "default" }> = {
    pending:  { label: "Pending",  color: "warning" },
    approved: { label: "Approved", color: "success" },
    rejected: { label: "Rejected", color: "error" },
  };
  const cfg = map[status] ?? { label: status, color: "default" };
  return <Chip label={cfg.label} size="small" color={cfg.color} />;
}

function DetailSkeleton() {
  return (
    <Box sx={{ maxWidth: 860, mx: "auto", px: { xs: 2, sm: 3, md: 0 }, py: { xs: 2, sm: 3, md: 4 } }}>
      <Skeleton variant="text" width={120} sx={{ mb: 3 }} />
      <Skeleton variant="text" width={200} height={36} sx={{ mb: 3 }} />
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Card variant="outlined">
            <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
              <Skeleton variant="text" width="60%" sx={{ mb: 1 }} />
              <Skeleton variant="rectangular" sx={{ width: "100%", aspectRatio: "4/3", borderRadius: 1 }} />
            </CardContent>
          </Card>
        </Grid>
      </Grid>
      <Card variant="outlined" sx={{ mb: 4 }}>
        <CardContent>
          <Skeleton variant="text" width="50%" sx={{ mb: 1.5 }} />
          <Skeleton variant="rectangular" height={8} sx={{ borderRadius: 4 }} />
        </CardContent>
      </Card>
    </Box>
  );
}

function ScreeningReviewDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [screening, setScreening] = useState<ScreeningDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [lightbox, setLightbox] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef({ active: false, startX: 0, startY: 0 });
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState("");
  const [acting, setActing] = useState(false);

  useEffect(() => {
    if (zoomLevel === 1) setOffset({ x: 0, y: 0 });
  }, [zoomLevel]);

  const closeLightbox = () => {
    setLightbox(null);
    setZoomLevel(1);
    setOffset({ x: 0, y: 0 });
    setIsDragging(false);
    dragRef.current.active = false;
  };

  const handleDragStart = (clientX: number, clientY: number) => {
    if (zoomLevel <= 1) return;
    dragRef.current = { active: true, startX: clientX - offset.x, startY: clientY - offset.y };
    setIsDragging(true);
  };

  const handleDragMove = (clientX: number, clientY: number) => {
    if (!dragRef.current.active) return;
    setOffset({ x: clientX - dragRef.current.startX, y: clientY - dragRef.current.startY });
  };

  const handleDragEnd = () => {
    dragRef.current.active = false;
    setIsDragging(false);
  };

  useEffect(() => {
    if (!id) return;
    api
      .get(`/api/superadmin/screenings/${id}`)
      .then((r) => setScreening(r.data))
      .catch((e) => setFetchError(e.response?.data?.error || "Failed to load screening"))
      .finally(() => setLoading(false));
  }, [id]);

  const handleApprove = async () => {
    if (!id || !screening) return;
    setActing(true);
    try {
      await api.post(`/api/superadmin/screenings/${id}/approve`);
      showAlert(`Screening #${id} approved successfully.`, "success");
      navigate("/superadmin/screenings");
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: string } } };
      showAlert(err.response?.data?.error || "Approval failed", "danger");
    } finally {
      setActing(false);
    }
  };

  const handleReject = async () => {
    if (!id || !screening) return;
    if (!rejectFeedback.trim()) {
      showAlert("Please provide a rejection reason.", "warning");
      return;
    }
    setActing(true);
    try {
      await api.post(`/api/superadmin/screenings/${id}/reject`, { reviewer_notes: rejectFeedback.trim() });
      showAlert(`Screening #${id} rejected.`, "warning");
      navigate("/superadmin/screenings");
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: string } } };
      showAlert(err.response?.data?.error || "Rejection failed", "danger");
    } finally {
      setActing(false);
    }
  };

  if (loading) return <DetailSkeleton />;

  if (fetchError || !screening) {
    return (
      <Box sx={{ p: 4 }}>
        <Alert severity="error">{fetchError ?? "Screening not found"}</Alert>
        <Button startIcon={<ArrowBackIcon />} sx={{ mt: 2 }} onClick={() => navigate("/superadmin/screenings")}>
          Back
        </Button>
      </Box>
    );
  }

  const isPending = screening.status === "pending";
  const confidence = screening.classification_confidence;

  return (
    <Box sx={{ maxWidth: 860, mx: "auto", px: { xs: 2, sm: 3, md: 0 }, py: { xs: 2, sm: 3, md: 4 } }}>

      {/* Back button */}
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/superadmin/screenings")}
        sx={{ mb: 3, textTransform: "none", color: "text.secondary" }}
      >
        All Screenings
      </Button>

      {/* Header */}
      <Stack direction="row" sx={{ alignItems: "center", gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Screening #{screening.id}
        </Typography>
        {statusChip(screening.status)}
      </Stack>

      {/* Certificate image */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Card variant="outlined" sx={{ height: "100%" }}>
            <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                Certificate of Indigency
              </Typography>
              {screening.certificate_url ? (
                <Box
                  component="img"
                  src={screening.certificate_url}
                  alt="Certificate"
                  onClick={() => setLightbox(screening.certificate_url)}
                  sx={{
                    width: "100%",
                    aspectRatio: "4/3",
                    objectFit: "cover",
                    borderRadius: 1,
                    cursor: "zoom-in",
                    display: "block",
                    "&:hover": { opacity: 0.88 },
                  }}
                />
              ) : (
                <Box
                  sx={{
                    width: "100%",
                    aspectRatio: "4/3",
                    bgcolor: "grey.100",
                    borderRadius: 1,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "text.disabled",
                    gap: 0.5,
                  }}
                >
                  <DescriptionIcon />
                  <Typography variant="caption">Not provided</Typography>
                </Box>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Metadata */}
      <Card variant="outlined" sx={{ mb: 3 }}>
        <CardContent>
          <Stack spacing={1.5}>
            <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
              <Typography variant="body2"><strong>Client ID:</strong> {screening.client_id}</Typography>
              <Typography variant="body2"><strong>Lawyer ID:</strong> {screening.lawyer_id}</Typography>
            </Box>
            {screening.created_at && (
              <Typography variant="body2">
                <strong>Submitted:</strong> {new Date(screening.created_at).toLocaleString()}
              </Typography>
            )}
            {screening.updated_at && screening.status !== "pending" && (
              <Typography variant="body2">
                <strong>Reviewed:</strong> {new Date(screening.updated_at).toLocaleString()}
              </Typography>
            )}
            {screening.reviewer_notes && (
              <Typography variant="body2" sx={{ fontStyle: "italic", color: "text.secondary" }}>
                <strong>Notes:</strong> {screening.reviewer_notes}
              </Typography>
            )}
          </Stack>
        </CardContent>
      </Card>

      {/* AI Classification */}
      {(screening.classification_label || screening.processing_state) && (
        <Card variant="outlined" sx={{ mb: 4 }}>
          <CardContent>
            <Typography variant="subtitle2" sx={{ mb: 1.5, fontWeight: 600 }}>
              AI Screening Result
            </Typography>
            {screening.processing_state && screening.processing_state !== "completed" && (
              <Chip
                label={screening.processing_state}
                size="small"
                color={screening.processing_state === "failed" ? "error" : "default"}
                sx={{ mb: 1 }}
              />
            )}
            {screening.classification_label && (
              <Stack direction="row" sx={{ alignItems: "center", gap: 2, mb: 1 }}>
                <Chip label={screening.classification_label} size="small" />
                {confidence != null && (
                  <Typography variant="body2" color="text.secondary">
                    {(confidence * 100).toFixed(1)}% confidence
                  </Typography>
                )}
              </Stack>
            )}
            {confidence != null && (
              <LinearProgress
                variant="determinate"
                value={confidence * 100}
                color={confidence > 0.7 ? "success" : confidence > 0.4 ? "warning" : "error"}
                sx={{ height: 8, borderRadius: 4 }}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* Approve / Reject — pending only */}
      {isPending && (
        <>
          <Divider sx={{ mb: 3 }} />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ mb: 2 }}>
            <Button
              variant="contained"
              color="success"
              startIcon={<CheckCircleIcon />}
              disabled={acting || showRejectForm}
              onClick={handleApprove}
            >
              Approve
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<CancelIcon />}
              disabled={acting}
              onClick={() => setShowRejectForm((v) => !v)}
            >
              {showRejectForm ? "Cancel Rejection" : "Reject"}
            </Button>
          </Stack>

          {showRejectForm && (
            <Box sx={{ mt: 1 }}>
              <TextField
                label="Rejection reason"
                multiline
                rows={3}
                fullWidth
                value={rejectFeedback}
                onChange={(e) => setRejectFeedback(e.target.value)}
                placeholder="Required — describe why the certificate was rejected"
                sx={{ mb: 2 }}
              />
              <Button
                variant="contained"
                color="error"
                disabled={acting || !rejectFeedback.trim()}
                onClick={handleReject}
              >
                Confirm Rejection
              </Button>
            </Box>
          )}
        </>
      )}

      {/* Lightbox */}
      <Dialog open={lightbox !== null} onClose={closeLightbox} maxWidth={false}>
        <DialogContent
          sx={{ p: 0, position: "relative", overflow: "hidden", height: "80vh", width: "90vw", maxWidth: 900, display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "rgba(0,0,0,0.92)" }}
          onMouseDown={(e) => handleDragStart(e.clientX, e.clientY)}
          onMouseMove={(e) => handleDragMove(e.clientX, e.clientY)}
          onMouseUp={handleDragEnd}
          onMouseLeave={handleDragEnd}
        >
          {lightbox && (
            <Box
              component="img"
              src={lightbox}
              alt="Certificate lightbox"
              sx={{
                transform: `scale(${zoomLevel}) translate(${offset.x / zoomLevel}px, ${offset.y / zoomLevel}px)`,
                transformOrigin: "center",
                maxWidth: "100%",
                maxHeight: "100%",
                objectFit: "contain",
                userSelect: "none",
                cursor: zoomLevel > 1 ? (isDragging ? "grabbing" : "grab") : "default",
                transition: isDragging ? "none" : "transform 0.1s ease",
              }}
              draggable={false}
            />
          )}

          {/* Lightbox controls */}
          <IconButton
            onClick={closeLightbox}
            sx={{ position: "absolute", top: 8, right: 8, color: "white", bgcolor: "rgba(0,0,0,0.5)", "&:hover": { bgcolor: "rgba(0,0,0,0.7)" } }}
          >
            <CloseIcon />
          </IconButton>

          <Box sx={{ position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)", display: "flex", alignItems: "center", gap: 1, bgcolor: "rgba(0,0,0,0.6)", borderRadius: 3, px: 2, py: 0.75 }}>
            <IconButton size="small" onClick={() => setZoomLevel((z) => Math.max(1, z - 0.25))} sx={{ color: "white", p: 0.5 }}>
              <ZoomOutIcon fontSize="small" />
            </IconButton>
            <Slider
              value={zoomLevel}
              min={1}
              max={4}
              step={0.25}
              onChange={(_, v) => { setZoomLevel(v as number); setOffset({ x: 0, y: 0 }); }}
              sx={{ width: 100, color: "white", "& .MuiSlider-thumb": { width: 14, height: 14 } }}
            />
            <IconButton size="small" onClick={() => setZoomLevel((z) => Math.min(4, z + 0.25))} sx={{ color: "white", p: 0.5 }}>
              <ZoomInIcon fontSize="small" />
            </IconButton>
            <Typography variant="caption" sx={{ color: "white", minWidth: 36, textAlign: "right" }}>
              {Math.round(zoomLevel * 100)}%
            </Typography>
          </Box>
        </DialogContent>
      </Dialog>
    </Box>
  );
}

export default ScreeningReviewDetail;
