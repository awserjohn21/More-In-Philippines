// A hard reload / hard navigation, not a router push: the error boundary sits above the Router,
// and after a crash the app's own state is the thing we do not trust.
export const reloadPage = () => window.location.reload();
export const goHomeHard = () => window.location.assign("/");
