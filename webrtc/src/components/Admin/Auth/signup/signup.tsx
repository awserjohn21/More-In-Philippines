import AccountCreation from "../signup/accountCreation";

// Lawyer Sign Up is now a single, self-contained flow (name, country, lawyer ID,
// key generation) — affidavit generation/submission and face verification are out
// of scope here, deferred to the lawyer profile (see accountCreation.tsx's header
// comment). There's no multi-step wizard left to orchestrate, so this is just a
// thin wrapper around the one screen.
const Signup = () => <AccountCreation />;

export default Signup;
