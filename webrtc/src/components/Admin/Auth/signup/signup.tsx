import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import Step1 from "../signup/credsVerification";
import Step2 from "../signup/affidavitGeneration";
import Step3 from "../signup/affidavitScreening";
import Step4 from "../signup/faceVerification";
import Step5 from "../signup/generateKey";
import { useAffidavitState } from "../../../States/AuthStates";

const Signup = () => {
    const [searchParams] = useSearchParams();
    // Start at step 2 (affidavit) when entering via needs_verification redirect — credentials already exist
    const [step, setStep] = useState(() => searchParams.get("npub") ? 2 : 1);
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
        {step === 4 && <Step4 isExisting={!!searchParams.get("npub")} onNext={next} onPrev={prev}/>}
        {step === 5 && <Step5 />}
        </>
    )
};

export default Signup;