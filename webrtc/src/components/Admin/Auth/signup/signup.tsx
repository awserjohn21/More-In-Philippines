import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import Step1 from "../signup/credsVerification";
import Step2 from "../signup/affidavitGeneration";
import Step3 from "../signup/affidavitScreening";
import Step4 from "../signup/faceVerification";
import Step5 from "../signup/generateKey";
import { useAffidavitState } from "../../../States/AuthStates";

const Signup = () => {
    const [step, setStep] = useState(1);
    const [searchParams] = useSearchParams();
    const { setFormData: setAffidavitData } = useAffidavitState((state) => state);

    useEffect(() => {
        const npub = searchParams.get("npub");
        if (npub) {
            setAffidavitData("npub", npub);
        }
    }, []);

    const next = () => setStep((s) => s + 1);
    const prev = () => setStep((s) => s - 1);

    return (
        <>
        {step === 1 && <Step1 onNext={next}/>}
        {step === 2 && <Step2 onNext={next} onPrev={prev}/>}
        {step === 3 && <Step3 onNext={next} onPrev={prev}/>}
        {step === 4 && <Step4 isExisting={false} onNext={next} onPrev={prev}/>}
        {step === 5 && <Step5 />}
        </>
    )
};

export default Signup;