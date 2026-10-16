// "Chat is open in another tab." with a "Use it here" button, shown wherever chat appears in a
// tab that doesn't run chat for this account. Pressing it moves chat to this tab and shows
// "Moving chat to this tab…" until it's ready. If the button does nothing, see chatTabLock.
import { Alert, Button } from "@mui/material";
import { useChatOwnership } from "./chatOwnership";
import { takeOverChat } from "./chatTabLock";

export function ChatElsewhereNotice() {
  const status = useChatOwnership((s) => s.status);

  if (status === "taking-over") {
    return <Alert severity="info">Moving chat to this tab…</Alert>;
  }
  if (status !== "elsewhere") {
    return null;
  }
  return (
    <Alert
      severity="info"
      action={
        <Button color="inherit" size="small" onClick={() => void takeOverChat()}>
          Use it here
        </Button>
      }
    >
      Chat is open in another tab.
    </Alert>
  );
}
