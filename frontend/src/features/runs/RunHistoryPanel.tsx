import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, History, Trash2, X } from "lucide-react";
import type { RunRecord } from "../../shared/types";
import { apiRequest } from "../../shared/api/client";

function RunHistoryPanel({
  projectId,
  runs,
  onClose,
  onClear,
}: {
  projectId: string;
  runs: RunRecord[];
  onClose: () => void;
  onClear: () => Promise<void>;
}) {
  const [runOverrides, setRunOverrides] = useState<Record<string, RunRecord>>({});
  const currentRuns = useMemo(
    () => runs.map((run) => runOverrides[run.id] ?? run),
    [runs, runOverrides],
  );
  const storeRunUpdates = (updates: Map<string, RunRecord>) => {
    if (updates.size === 0) return;
    setRunOverrides((current) => ({ ...current, ...Object.fromEntries(updates) }));
  };
  const storeRunUpdate = (run: RunRecord) => {
    setRunOverrides((current) => ({ ...current, [run.id]: run }));
  };
  const [selectedRun, setSelectedRun] = useState<RunRecord | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [logs, setLogs] = useState<{ stdout: string; stderr: string; submissionError?: string; slurmJobId?: string } | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [actionError, setActionError] = useState("");

  const activeRunKey = currentRuns
    .filter((run) => run.status === "Queued" || run.status === "Running")
    .map((run) => run.id)
    .join("|");

  useEffect(() => {
    if (!activeRunKey) return;
    let cancelled = false;

    const activeRunIds = activeRunKey.split("|").filter(Boolean);
    const refreshStatuses = async () => {
      const results = await Promise.allSettled(
        activeRunIds.map((runId) => apiRequest<RunRecord>(
          `/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`,
        )),
      );
      if (cancelled) return;

      const updates = new Map<string, RunRecord>();
      results.forEach((result) => {
        if (result.status === "fulfilled") updates.set(result.value.id, result.value);
      });
      if (updates.size) {
        storeRunUpdates(updates);
        setSelectedRun((selected) => selected ? updates.get(selected.id) ?? selected : selected);
      }
    };

    void refreshStatuses();
    const timer = window.setInterval(() => void refreshStatuses(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // Polling restarts whenever the active run IDs or statuses change.
  }, [projectId, activeRunKey]);

  const openRun = async (run: RunRecord) => {
    setSelectedRun(run);
    setLogs(null);
    setLogsError("");
    setLogsLoading(true);
    try {
      const latest = await apiRequest<RunRecord>(
        `/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(run.id)}`,
      );
      setSelectedRun(latest);
      storeRunUpdate(latest);
      const result = await apiRequest<{ stdout: string; stderr: string; submissionError?: string; slurmJobId?: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(run.id)}/logs`,
      );
      setLogs(result);
    } catch (error) {
      setLogsError(error instanceof Error ? error.message : "Could not retrieve HPC logs.");
    } finally {
      setLogsLoading(false);
    }
  };

  const refreshLogs = async () => {
    if (!selectedRun) return;
    await openRun(selectedRun);
  };

  const cancelRun = async () => {
    if (!selectedRun) return;
    setActionError("");
    try {
      const updated = await apiRequest<RunRecord>(
        `/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(selectedRun.id)}/cancel`,
        { method: "POST" },
      );
      setSelectedRun(updated);
      storeRunUpdate(updated);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not cancel the SLURM job.");
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside className="history-drawer">
        <div className="drawer-header">
          <div><div className="eyebrow">PROJECT EXECUTIONS</div><h2>Run history</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Close run history"><X size={18} /></button>
        </div>
        {selectedRun ? (
          <div className="run-detail">
            <button className="back-link" onClick={() => { setSelectedRun(null); setLogs(null); setLogsError(""); setActionError(""); }}><ArrowLeft size={14} />All runs</button>
            <h3>{selectedRun.name}</h3>
            <span className={`run-status status-${selectedRun.status.toLowerCase()}`}>{selectedRun.status}</span>
            {selectedRun.slurmJobId && <p className="page-description">SLURM Job ID: {selectedRun.slurmJobId}</p>}
            {selectedRun.status === "Queued" || selectedRun.status === "Running" ? (
              <div className="modal-actions" style={{ justifyContent: "flex-start", marginTop: 12, paddingTop: 0, borderTop: 0 }}>
                <button className="danger-button compact-button" onClick={() => void cancelRun()}>Cancel job</button>
                <button className="secondary-button compact-button" onClick={() => void refreshLogs()}>Refresh logs</button>
              </div>
            ) : (
              <div className="modal-actions" style={{ justifyContent: "flex-start", marginTop: 12, paddingTop: 0, borderTop: 0 }}>
                <button className="secondary-button compact-button" onClick={() => void refreshLogs()}>Refresh logs</button>
              </div>
            )}
            {actionError && <div className="form-error">{actionError}</div>}
            {logsLoading ? (
              <div className="placeholder-panel compact-empty"><h2>Retrieving HPC logs</h2><p>Reading this run's stdout and stderr files.</p></div>
            ) : logsError ? (
              <div className="log-section"><strong>Could not retrieve logs</strong><pre>{logsError}</pre></div>
            ) : (
              <>
                {logs?.submissionError && <div className="log-section"><strong>Submission error</strong><pre>{logs.submissionError}</pre></div>}
                <div className="log-section"><strong>stdout · HPC log</strong><pre>{logs?.stdout || "No stdout output recorded yet."}</pre></div>
                <div className="log-section"><strong>stderr · HPC log</strong><pre>{logs?.stderr || "No stderr output recorded yet."}</pre></div>
              </>
            )}
          </div>
        ) : currentRuns.length === 0 ? (
          <div className="history-empty"><div className="empty-icon"><History size={24} /></div><h3>No runs yet</h3><p>Run All submissions and their SLURM job status will appear here.</p></div>
        ) : (
          <div className="run-list">
            {currentRuns.map((run) => (
              <button className="run-row" key={run.id} onClick={() => void openRun(run)} title="Click to retrieve stdout and stderr from the HPC">
                <div className="run-row-main"><strong>{run.name}</strong><span>{run.startedAt}{run.slurmJobId ? ` · Job ${run.slurmJobId}` : ""}</span></div>
                <span className={`run-status status-${run.status.toLowerCase()}`}>{run.status}</span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        )}
        {currentRuns.length > 0 && !selectedRun && (
          <div className="drawer-footer">
            {confirmClear ? <><span>Clear run records and HPC log files?</span><button className="text-button danger-text" onClick={() => { void onClear().then(() => setConfirmClear(false)); }}>Confirm clear</button><button className="text-button" onClick={() => setConfirmClear(false)}>Keep</button></> : <button className="text-button danger-text" onClick={() => setConfirmClear(true)}><Trash2 size={14} />Clear history</button>}
          </div>
        )}
      </aside>
    </div>
  );
}

export default RunHistoryPanel;
