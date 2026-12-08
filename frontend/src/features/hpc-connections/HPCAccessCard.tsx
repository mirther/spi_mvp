import { formatLeaseTime } from "./formatLeaseTime";
import type { HPCAccessState } from "../../shared/types";
import type { HPCWorkerStatus } from "./accessApi";

type Props = {
  access: HPCAccessState | null;
  leaseActive: boolean;
  secondsRemaining: number;
  busy: boolean;
  disabled: boolean;
  workerStatus: HPCWorkerStatus | null;
  workerStatusError: string;
  provisioning: boolean;
  provisioningError: string;
  onConnect: () => void;
  onDisconnect: () => void;
  onInitialize: () => void;
  onRefreshWorkerStatus: () => void;
};

export default function HPCAccessCard({
  access,
  leaseActive,
  secondsRemaining,
  busy,
  disabled,
  workerStatus,
  workerStatusError,
  provisioning,
  provisioningError,
  onConnect,
  onDisconnect,
  onInitialize,
  onRefreshWorkerStatus,
}: Props) {
  const isExpired = access?.state === "expired" || (access?.connected && secondsRemaining === 0);
  const actionDisabled = busy || disabled || provisioning;

  return (
    <div className={`hpc-access-card ${leaseActive ? "hpc-access-connected" : ""}`}>
      <div className="hpc-access-heading">
        <span className={`status-dot ${access?.connected ? "hpc-dot-connected" : "hpc-dot-disconnected"}`} />
        <span>HPC ACCESS</span>
      </div>
      <div className="hpc-access-state">
        {leaseActive
          ? `Connected to ${access?.profileName || "HPC"}`
          : isExpired
            ? "Access lease expired"
            : "Not connected"}
      </div>
      {leaseActive && (
        <>
          <div className="hpc-access-countdown">Expires in {formatLeaseTime(secondsRemaining)}</div>
          <div className="hpc-worker-readiness" aria-live="polite">
            {workerStatusError ? (
              <>
                <div className="hpc-worker-warning">Could not check HPC environment.</div>
                <div className="hpc-worker-message">{workerStatusError}</div>
                <button
                  type="button"
                  className="hpc-worker-button hpc-worker-secondary"
                  onClick={onRefreshWorkerStatus}
                  disabled={actionDisabled}
                >
                  Check again
                </button>
              </>
            ) : !workerStatus ? (
              <div className="hpc-worker-message">Checking remote HPC environment…</div>
            ) : workerStatus.ready ? (
              <div className="hpc-worker-ready">HPC processing environment ready</div>
            ) : (
              <>
                <div className="hpc-worker-warning">
                  {workerStatus.state === "not_initialized"
                    ? "HPC environment not initialized"
                    : "HPC environment incomplete"}
                </div>
                <div className="hpc-worker-message">
                  SPI needs to create the remote folders, deploy its worker files and install Python dependencies.
                </div>
                {workerStatus.missing.length > 0 && (
                  <div className="hpc-worker-missing">
                    Missing: {workerStatus.missing.slice(0, 4).join(", ")}
                    {workerStatus.missing.length > 4 ? ` and ${workerStatus.missing.length - 4} more` : ""}
                  </div>
                )}
                {provisioningError && <div className="hpc-worker-error" role="alert">{provisioningError}</div>}
                <button
                  type="button"
                  className="hpc-worker-button"
                  onClick={onInitialize}
                  disabled={actionDisabled}
                >
                  {provisioning ? "Installing HPC environment…" : "Initialize HPC environment"}
                </button>
                {provisioning && (
                  <div className="hpc-worker-message">
                    Creating remote folders, copying workers and installing Python dependencies. This can take several minutes.
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
      <button
        className={`hpc-access-button ${leaseActive ? "hpc-access-disconnect" : "hpc-access-connect"}`}
        onClick={leaseActive ? onDisconnect : onConnect}
        disabled={actionDisabled}
      >
        {busy
          ? "Working…"
          : leaseActive
            ? "Disconnect"
            : isExpired
              ? "Reconnect to HPC"
              : "Connect to HPC"}
      </button>
    </div>
  );
}
