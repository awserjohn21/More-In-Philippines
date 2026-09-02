import { useState } from "react";
import { Box } from "@mui/material";
import Step2 from "../signup/idVerification";
import Step3 from "../signup/faceVerification";

const Verification = () => {
  const [step, setStep] = useState(2);

  const next = () => setStep(s => s + 1);
  const prev = () => setStep(s => s - 1);

  return (
    <>
      {step === 2 && (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
          <Box sx={{
            width: "100%",
            maxWidth: 560,
            bgcolor: "white",
            borderRadius: 3,
            border: "1px solid",
            borderColor: "divider",
            p: { xs: 3, sm: 4 },
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
          }}>
            <Step2 onNext={next} onPrev={prev} />
          </Box>
        </Box>
      )}
      {step === 3 && <Step3 isExisting={true}/>}
    </>
  );
};

export default Verification;
