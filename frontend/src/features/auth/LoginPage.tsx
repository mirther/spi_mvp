import { useState } from "react";
import type { FormEvent } from "react";
import { Activity, KeyRound } from "lucide-react";

function LoginPage({
  onLogin,
  setupRequired,
  backendError,
}: {
  onLogin: (username: string, password: string) => Promise<void>;
  setupRequired: boolean;
  backendError: string;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await onLogin(username, password);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Sign-in failed.");
    } finally {
      setSubmitting(false);
      setPassword("");
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-mark"><Activity size={22} /></div>
          <div><div className="brand-name">SPI</div><div className="brand-subtitle">Seismic Processing Interface</div></div>
        </div>
        {setupRequired ? (
          <div className="auth-setup-message">
            <div className="auth-icon"><KeyRound size={22} /></div>
            <h1>Set up your administrator</h1>
            <p>No SPI account exists yet. Create the single local administrator account from your SPI project directory using PowerShell or a terminal:</p>
            <pre>docker compose exec backend python -m app.cli create-admin</pre>
            <p className="auth-muted">The password is entered interactively and stored as an Argon2id hash. There is no public registration page.</p>
          </div>
        ) : (
          <>
            <div className="auth-heading"><h1>Welcome back</h1><p>Sign in to your local SPI workspace.</p></div>
            <form className="auth-form" onSubmit={submit}>
              <div className="form-field">
                <label htmlFor="spi-username">Username</label>
                <input id="spi-username" name="username" autoComplete="username" required maxLength={64} value={username} onChange={(event) => setUsername(event.target.value)} autoFocus />
              </div>
              <div className="form-field">
                <label htmlFor="spi-password">Password</label>
                <input id="spi-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
              </div>
              {(error || backendError) && <div className="auth-error" role="alert">{error || backendError}</div>}
              <button className="primary-button auth-submit" type="submit" disabled={submitting || !username.trim() || !password}>
                <KeyRound size={15} />{submitting ? "Signing in…" : "Sign in"}
              </button>
            </form>
            <p className="auth-footer-note">Single-user local installation · Registration is disabled</p>
          </>
        )}
        {backendError && setupRequired && <div className="auth-error" role="alert">{backendError}</div>}
      </div>
    </div>
  );
}

export default LoginPage;
