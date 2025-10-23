import React, { useState } from "react";
import Step2 from "../signup/idVerification";
import Step3 from "../signup/faceVerification";

import { isStep1Valid, isStep2Valid, isStep3Valid, isAllStepsValid } from "../../../Utils/GlobalUtils";
import { useRegisterState, useIdState } from "../../../States/AuthStates";

const Verification = () => {
  const [step, setStep] = useState(2);
  const {formData: idData} = useIdState((state) => state)

  
  const next = () => setStep(s => s + 1);
  const prev = () => setStep(s => s - 1);

  const moveToNextStep = () => {
    
    let isValid = false
    switch (step) {
        case 2:
            isValid = isStep2Valid(idData)
            break;
        case 3:
            
            break;   
        default:
            break;
    }
    if (isValid) {
        next();
    }else{
        alert("Please complete all required fields before continuing.");
    }
  };

  return (
    <>
      {step === 2 && <Step2 onNext={moveToNextStep} onPrev={prev} />}
      {step === 3 && <Step3 isExisting={true}/>}
    </>
  );
};

export default Verification;
