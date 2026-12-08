import { useState, type FormEvent } from "react";
import { KeyRound, X } from "lucide-react";

type Props = {
  open: boolean;
  busy: boolean;
  error: string;
  profileName?: string | null;
  onCancel: () => void;
  onSubmit: (passphrase: string) => void;
};

export default function PassphraseModal({
  open,
  busy,
  error,
  profileName,
  onCancel,
  onSubmit,
}: Props) {
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);

  const cancel = () => {
    if (busy) return;
    setPassphrase("");
    setShowPassphrase(false);
    onCancel();
  };

  if (!open) return null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const submittedValue = passphrase;
    setPassphrase("");
    setShowPassphrase(false);
    onSubmit(submittedValue);
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <form
        className="modal-card passphrase-modal"
        onSubmit={submit}
        autoComplete="off"
        role="dialog"
        aria-modal="true"
        aria-labelledby="spi-hpc-passphrase-title"
        aria-describedby="spi-hpc-passphrase-description"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) {
            event.preventDefault();
            cancel();
          }
        }}
      >
        <div className="modal-header">
          <div>
            <div className="eyebrow">HPC AUTHENTICATION</div>
            <h2 id="spi-hpc-passphrase-title">Unlock SSH private key</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close dialog"
            disabled={busy}
            onClick={cancel}
          >
            <X size={17} />
          </button>
        </div>

        <div className="passphrase-profile">
          <KeyRound size={17} />
          <span>{profileName || "Selected HPC connection"}</span>
        </div>

        <p className="modal-intro" id="spi-hpc-passphrase-description">
          Enter the passphrase protecting your private key. It is used locally
          by OpenSSH to unlock the key; the passphrase is not sent to the HPC
          server or saved in SPI.
        </p>

        <div className="form-field">
          <label htmlFor="spi-hpc-passphrase">Private-key passphrase</label>
          <input
            id="spi-hpc-passphrase"
            type={showPassphrase ? "text" : "password"}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            disabled={busy}
            maxLength={1024}
            placeholder="Enter passphrase (leave blank if key is unencrypted)"
          />
        </div>

        <label className="passphrase-show">
          <input
            type="checkbox"
            checked={showPassphrase}
            onChange={(event) => setShowPassphrase(event.target.checked)}
            disabled={busy}
          />
          Show passphrase
        </label>

        {error && (
          <div className="connection-message connection-message-error" role="alert">
            {error}
          </div>
        )}

        <div className="passphrase-security-note">
          Sent once to the local SPI backend. Not stored in the database,
          configuration, browser storage or logs.
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={cancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={busy}>
            {busy ? "Unlocking…" : "Unlock key & connect"}
          </button>
        </div>
      </form>
    </div>
  );
}
