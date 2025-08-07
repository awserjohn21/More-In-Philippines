import React, {useState} from "react";
import Step1 from "./credsVerification";
import Step2 from "./idVerification";
import Step3 from "./faceVerification";



const Signup = () => {
    const [step, setStep] = useState(1);

    const next = () => setStep((s) => s + 1);
    const prev = () => setStep((s) => s - 1);


    return (
        <>
        {step === 1 && <Step1 onNext={next}/>}
        {step === 2 && <Step2 onNext={next} onPrev={prev}/>}
        {step === 3 && <Step3 />}
        </>
    )
};

export default Signup;