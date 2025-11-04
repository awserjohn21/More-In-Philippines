import React, { useState } from "react";
import Step2 from "../signup/idVerification";
import Step3 from "../signup/faceVerification";

const Verification = () => {
  const [step, setStep] = useState(2);

  const next = () => setStep(s => s + 1);
  const prev = () => setStep(s => s - 1);

  return (
    <>
      {step === 2 && <Step2 onNext={next} onPrev={prev} />}
      {step === 3 && <Step3 isExisting={true}/>}
    </>
  );
};

export default Verification;
