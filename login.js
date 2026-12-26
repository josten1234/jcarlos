const form = document.getElementById("loginForm");
const usernameInput = document.getElementById("username");
const passwordInput = document.getElementById("password");
const errorEl = document.getElementById("loginError");
const loginBtn = document.getElementById("loginBtn");

// If already logged in, go straight to the music.
fetch("/api/me")
  .then((res) => {
    if (res.ok) location.href = "/index.html";
  })
  .catch(() => {});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.textContent = "";
  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  if (!username || !password) {
    errorEl.textContent = "Enter your username and password.";
    return;
  }
  loginBtn.disabled = true;
  loginBtn.textContent = "Logging in…";
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      errorEl.textContent = data.error || "Could not log in.";
      return;
    }
    location.href = "/index.html";
  } catch (err) {
    errorEl.textContent = "Cannot reach the server.";
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "Log in";
  }
});
