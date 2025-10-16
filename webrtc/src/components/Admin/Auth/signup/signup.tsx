import React, {useState} from "react";
import Step1 from "../signup/credsVerification";
import Step2 from "./idVerification";
import Step3 from "../signup/faceVerification";
import Step4 from "../signup/generateKey";

import { isStep1Valid, isStep2Valid, isStep3Valid, isAllStepsValid } from "../../../Utils/GlobalUtils";
import { useRegisterState, useIdState } from "../../../States/AuthStates";


const Signup = () => {
    const [step, setStep] = useState(1);
    const {formData} = useRegisterState((state) => state)
    const {formData: idData} = useIdState((state) => state)

    const next = () => setStep((s) => s + 1);
    const prev = () => setStep((s) => s - 1);

    const moveToNextStep = () => {
        let isValid = false
        switch (step) {
            case 1:
                isValid = isStep1Valid(formData)
                break;
            case 2:
                isValid = isStep2Valid(idData)
                break;
            case 3:
                
                break;
            case 4:
                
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
        {step === 1 && <Step1 onNext={moveToNextStep}/>}
        {step === 2 && <Step2 onNext={moveToNextStep} onPrev={prev}/>}
        {step === 3 && <Step3 isExisting={false} onNext={moveToNextStep} onPrev={prev}/>}
        {step === 4 && <Step4 />}
        </>
    )
};

export default Signup;