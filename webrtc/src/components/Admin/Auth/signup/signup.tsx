import React, {useState} from "react";
import Step1 from "../signup/credsVerification";
import Step2 from "./idVerification";
import Step3 from "../signup/faceVerification";
import Step4 from "../signup/generateKey";

const Signup = () => {
    const [step, setStep] = useState(1);

    const next = () => setStep((s) => s + 1);
    const prev = () => setStep((s) => s - 1);

    return (
        <>
        {step === 1 && <Step1 onNext={next}/>}
        {step === 2 && <Step2 onNext={next} onPrev={prev}/>}
        {step === 3 && <Step3 isExisting={false} onNext={next} onPrev={prev}/>}
        {step === 4 && <Step4 />}
        </>
    )
};

export default Signup;