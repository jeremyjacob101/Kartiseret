const params = new URLSearchParams(window.location.search);
const status = document.querySelector("#status");
const continueLink = document.querySelector("#continue");
const isHebrew = params.get("language") === "he";
const codeChallenge = params.get("challenge") ?? "";

document.documentElement.lang = isHebrew ? "he" : "en";
document.documentElement.dir = isHebrew ? "rtl" : "ltr";

function showError() {
  status.textContent = isHebrew
    ? "לא ניתן להשלים את ההתחברות. חזרו לאפליקציה ונסו שוב."
    : "We could not finish signing in. Return to the app and try again.";
}

if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
  showError();
} else {
  try {
    const response = await fetch("/api/auth/native-handoff", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ codeChallenge }),
    });
    const result = await response.json();
    if (!response.ok || !/^[A-Za-z0-9_-]{43}$/.test(result.code ?? "")) {
      throw new Error("The handoff was not created.");
    }

    const appURL = `kartiseret://auth-complete?code=${encodeURIComponent(result.code)}`;
    status.textContent = isHebrew
      ? "פותחים את כרטיסרט…"
      : "Opening Kartiseret…";
    continueLink.href = appURL;
    continueLink.textContent = isHebrew ? "פתיחת כרטיסרט" : "Open Kartiseret";
    continueLink.hidden = false;
    window.location.replace(appURL);
  } catch {
    showError();
  }
}
