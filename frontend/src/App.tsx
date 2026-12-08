import "./App.css";
import { useEffect, useRef, useState } from "react";
import { Activity, ChevronRight, Database, FolderKanban, LogOut, Network, Server, X } from "lucide-react";
import type { ClusterConfig, HPCAccessState, Page, Project, AuthUser } from "./shared/types";
import { ApiError, apiRequest } from "./shared/api/client";
import { makeId } from "./shared/utils/makeId";
import { fetchWorkspaceData } from "./shared/api/workspace";
import { initialClusterConfigs } from "./features/cluster-configurations/defaults";
import LoginPage from "./features/auth/LoginPage";
import ProjectsPage from "./features/projects/ProjectsPage";
import ProjectWorkspace from "./features/pipeline/ProjectWorkspace";
import ClusterConfigurationsPage from "./features/cluster-configurations/ClusterConfigurationsPage";
import DataAssetsPage from "./features/data-assets/DataAssetsPage";
import HPCConnectionsPage from "./features/hpc-connections/HPCConnectionsPage";
import PassphraseModal from "./features/hpc-connections/PassphraseModal";
import HPCAccessCard from "./features/hpc-connections/HPCAccessCard";
import {
  disconnectHpcAccess,
  getHpcAccessState,
  getHpcWorkerStatus,
  initializeHpcEnvironment,
  requestHpcConnection,
  submitHpcPassphrase,
  type HPCWorkerStatus,
} from "./features/hpc-connections/accessApi";

const navigation: { label: Page; icon: typeof FolderKanban }[] = [
  { label: "Projects", icon: FolderKanban },
  { label: "Data Assets", icon: Database },
  { label: "HPC Connections", icon: Network },
  { label: "Cluster Configurations", icon: Server },
];

function App() {
  const [page, setPage] = useState<Page>("Projects");
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [clusterConfigs, setClusterConfigs] = useState<ClusterConfig[]>([]);
  const [notice, setNotice] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [setupRequired, setSetupRequired] = useState(false);
  const [hpcAccess, setHpcAccess] = useState<HPCAccessState | null>(null);
  const [hpcAccessBusy, setHpcAccessBusy] = useState(false);
  const [hpcWorkerStatus, setHpcWorkerStatus] = useState<HPCWorkerStatus | null>(null);
  const [hpcWorkerStatusError, setHpcWorkerStatusError] = useState("");
  const [hpcProvisioning, setHpcProvisioning] = useState(false);
  const [hpcProvisioningError, setHpcProvisioningError] = useState("");
  const [passphraseModalOpen, setPassphraseModalOpen] = useState(false);
  const [passphraseError, setPassphraseError] = useState("");
  const [passphraseProfileName, setPassphraseProfileName] = useState<string | null>(null);
  const [passphraseProfileId, setPassphraseProfileId] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState(0);
  const saveTimersRef = useRef<Map<string, number>>(new Map());

  const showNotice = (message: string) => setNotice(message);

  useEffect(() => () => {
    for (const timer of saveTimersRef.current.values()) window.clearTimeout(timer);
    saveTimersRef.current.clear();
  }, []);

  const loadWorkspace = async () => {
    setIsLoading(true);
    setWorkspaceError("");
    try {
      const { projects: savedProjects, configs } = await fetchWorkspaceData(initialClusterConfigs);
      setProjects(savedProjects);
      setClusterConfigs(configs);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown connection error";
      setWorkspaceError(`Could not load saved SPI data: ${message}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const handleUnauthorized = () => {
      setAuthUser(null);
      setHpcAccess(null);
      setHpcWorkerStatus(null);
      setHpcWorkerStatusError("");
      setHpcProvisioningError("");
      setProjects([]);
      setClusterConfigs([]);
      setActiveProjectId(null);
      setWorkspaceError("");
      setAuthError("Your SPI session has expired. Please sign in again.");
    };
    window.addEventListener("spi:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("spi:unauthorized", handleUnauthorized);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const restoreSession = async () => {
      let sessionRestored = false;

      try {
        const user = await apiRequest<AuthUser>("/api/auth/me");
        if (cancelled) return;

        setAuthUser(user);
        sessionRestored = true;

        const { projects: savedProjects, configs } = await fetchWorkspaceData(initialClusterConfigs);
        if (cancelled) return;

        setProjects(savedProjects);
        setClusterConfigs(configs);
        setWorkspaceError("");
      } catch (error) {
        if (sessionRestored) {
          if (!cancelled) {
            const message = error instanceof Error ? error.message : "Unknown connection error";
            setWorkspaceError(`Could not load saved SPI data: ${message}`);
          }
        } else if (error instanceof ApiError && error.status === 401) {
          try {
            const status = await apiRequest<{ admin_configured: boolean }>("/api/auth/status");
            if (!cancelled) setSetupRequired(!status.admin_configured);
          } catch (statusError) {
            if (!cancelled) setAuthError(statusError instanceof Error ? statusError.message : "Could not contact SPI backend.");
          }
        } else if (!cancelled) {
          setAuthError(error instanceof Error ? error.message : "Could not contact SPI backend.");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          setAuthReady(true);
        }
      }
    };
    void restoreSession();
    return () => { cancelled = true; };
  }, []);

  const refreshHpcAccess = async () => {
    const state = await getHpcAccessState();
    setHpcAccess(state);
    setClockNow(Date.now());
    return state;
  };

  const authUserId = authUser?.id;

  useEffect(() => {
    if (!authUserId) return;

    let cancelled = false;
    const pollAccess = async () => {
      try {
        const state = await getHpcAccessState();
        if (!cancelled) {
          setHpcAccess(state);
          setClockNow(Date.now());
        }
      } catch (error) {
        if (!cancelled && !(error instanceof ApiError && error.status === 401)) {
          setNotice(error instanceof Error ? error.message : "Could not read HPC access state.");
        }
      }
    };

    void pollAccess();
    const pollTimer = window.setInterval(pollAccess, 10000);
    const clockTimer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      window.clearInterval(clockTimer);
    };
  }, [authUserId]);

  const handleHpcConnect = async () => {
    setHpcAccessBusy(true);
    setPassphraseError("");
    try {
      const result = await requestHpcConnection();
      if (result.state === "passphrase_required") {
        setPassphraseProfileName(result.profileName ?? null);
        setPassphraseProfileId(result.profileId ?? null);
        setPassphraseModalOpen(true);
        showNotice("Enter your SSH private-key passphrase to continue.");
        return;
      }
      if (!result.connected) {
        throw new Error("HPC connection was not established.");
      }
      setHpcAccess(result);
      showNotice(`HPC access connected for ${result.leaseMinutes} minutes.`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not connect to HPC.");
      try { await refreshHpcAccess(); } catch { /* Status is refreshed by polling. */ }
    } finally {
      setHpcAccessBusy(false);
    }
  };

  const handleHpcPassphraseSubmit = async (passphrase: string) => {
    setHpcAccessBusy(true);
    setPassphraseError("");
    try {
      if (!passphraseProfileId) {
        throw new Error("The HPC profile for this authentication prompt is missing. Close it and click Connect again.");
      }
      const connectedState = await submitHpcPassphrase(passphrase, passphraseProfileId);
      if (!connectedState.connected) {
        throw new Error("HPC connection was not established.");
      }
      setHpcAccess(connectedState);
      setPassphraseModalOpen(false);
      setPassphraseProfileName(null);
      setPassphraseProfileId(null);
      showNotice(`HPC access connected for ${connectedState.leaseMinutes} minutes.`);
    } catch (error) {
      setPassphraseError(error instanceof Error ? error.message : "Could not unlock the SSH key.");
    } finally {
      setHpcAccessBusy(false);
    }
  };

  const handleHpcDisconnect = async () => {
    setHpcAccessBusy(true);
    try {
      const state = await disconnectHpcAccess();
      setHpcAccess(state);
      setHpcWorkerStatus(null);
      setHpcWorkerStatusError("");
      setHpcProvisioningError("");
      showNotice("HPC access disconnected. Your SPI login remains active.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not disconnect HPC access.");
    } finally {
      setHpcAccessBusy(false);
    }
  };

  const hpcSecondsRemaining = hpcAccess?.connected && hpcAccess.expiresAt
    ? Math.max(0, Math.ceil((Date.parse(hpcAccess.expiresAt) - clockNow) / 1000))
    : 0;
  const hpcLeaseActive = Boolean(hpcAccess?.connected && hpcSecondsRemaining > 0);
  const workerStatusLeaseKey = hpcLeaseActive
    ? `${hpcAccess?.profileId ?? ""}:${hpcAccess?.connectedAt ?? hpcAccess?.expiresAt ?? "active"}`
    : null;

  useEffect(() => {
    let cancelled = false;
    if (!workerStatusLeaseKey) {
      setHpcWorkerStatus(null);
      setHpcWorkerStatusError("");
      setHpcProvisioningError("");
      return () => { cancelled = true; };
    }

    setHpcWorkerStatus(null);
    setHpcWorkerStatusError("");
    setHpcProvisioningError("");
    getHpcWorkerStatus()
      .then((status) => {
        if (!cancelled) setHpcWorkerStatus(status);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setHpcWorkerStatusError(
            error instanceof Error ? error.message : "Could not check the remote HPC environment.",
          );
        }
      });

    return () => { cancelled = true; };
  }, [workerStatusLeaseKey]);

  const refreshHpcWorkerStatus = async () => {
    setHpcWorkerStatusError("");
    try {
      const status = await getHpcWorkerStatus();
      setHpcWorkerStatus(status);
      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not check the remote HPC environment.";
      setHpcWorkerStatusError(message);
      throw error;
    }
  };

  const handleHpcInitialize = async () => {
    if (!hpcLeaseActive) {
      setHpcProvisioningError("Connect to HPC before initializing its processing environment.");
      return;
    }
    setHpcProvisioning(true);
    setHpcProvisioningError("");
    try {
      const result = await initializeHpcEnvironment();
      setHpcWorkerStatus(result.status);
      if (!result.status.ready) {
        throw new Error("The remote installation finished, but its verification checks did not all pass.");
      }
      showNotice(result.cleanupWarning || (result.alreadyInitialized
        ? "The HPC processing environment is already initialized."
        : "HPC processing environment initialized successfully."));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not initialize the HPC environment.";
      setHpcProvisioningError(message);
      showNotice(message);
    } finally {
      setHpcProvisioning(false);
    }
  };

  const handleLogin = async (username: string, password: string) => {
    setAuthError("");
    setWorkspaceError("");
    await apiRequest<AuthUser>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    const user = await apiRequest<AuthUser>("/api/auth/me");
    setAuthUser(user);
    setSetupRequired(false);
    await loadWorkspace();
  };

  const handleLogout = async () => {
    try {
      await apiRequest<void>("/api/auth/logout", { method: "POST" });
    } finally {
      setAuthUser(null);
      setHpcAccess(null);
      setHpcWorkerStatus(null);
      setHpcWorkerStatusError("");
      setHpcProvisioningError("");
      setProjects([]);
      setClusterConfigs([]);
      setActiveProjectId(null);
      setWorkspaceError("");
      setPage("Projects");
      setNotice("");
    }
  };

  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;

  const openProject = (projectId: string) => {
    setActiveProjectId(projectId);
    setPage("Projects");
  };

  const updateProject = (updatedProject: Project) => {
    // Update the UI immediately; persist the latest snapshot after a short pause.
    setProjects((current) =>
      current.map((project) => (project.id === updatedProject.id ? updatedProject : project)),
    );

    const existingTimer = saveTimersRef.current.get(updatedProject.id);
    if (existingTimer !== undefined) window.clearTimeout(existingTimer);

    const timer = window.setTimeout(() => {
      void apiRequest<Project>(`/api/projects/${encodeURIComponent(updatedProject.id)}`, {
        method: "PUT",
        body: JSON.stringify(updatedProject),
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Unknown save error";
        setNotice(`Could not save project changes: ${message}`);
      }).finally(() => {
        saveTimersRef.current.delete(updatedProject.id);
      });
    }, 450);

    saveTimersRef.current.set(updatedProject.id, timer);
  };

  const createProject = async (name: string, description: string) => {
    const project: Project = {
      id: makeId(),
      name,
      description,
      nodes: [],
      connections: [],
      clusterConfigId: clusterConfigs[0]?.id ?? "",
      runs: [],
    };

    const savedProject = await apiRequest<Project>("/api/projects", {
      method: "POST",
      body: JSON.stringify(project),
    });
    setProjects((current) => [...current, savedProject]);
    openProject(savedProject.id);
  };

  const updateClusterConfigs = async (updatedConfigs: ClusterConfig[]) => {
    const previousConfigs = clusterConfigs;
    setClusterConfigs(updatedConfigs);
    try {
      const savedConfigs = await apiRequest<ClusterConfig[]>("/api/cluster-configurations", {
        method: "PUT",
        body: JSON.stringify(updatedConfigs),
      });
      setClusterConfigs(savedConfigs);
    } catch (error) {
      setClusterConfigs(previousConfigs);
      const message = error instanceof Error ? error.message : "Unknown save error";
      setNotice(`Could not save cluster configurations: ${message}`);
    }
  };

  if (!authReady) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-loading">
          <div className="brand-mark"><Activity size={21} /></div>
          <h1>SPI</h1>
          <p>Checking local session…</p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <LoginPage
        onLogin={handleLogin}
        setupRequired={setupRequired}
        backendError={authError}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Activity size={21} /></div>
          <div className="brand-copy">
            <div className="brand-name">SPI</div>
            <div className="brand-subtitle">Seismic Processing Interface</div>
          </div>
        </div>

        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          {navigation.map(({ label, icon: Icon }) => {
            const selected = page === label && !activeProject;
            return (
              <button
                className={`nav-item ${selected ? "active" : ""}`}
                key={label}
                onClick={() => {
                  setActiveProjectId(null);
                  setPage(label);
                }}
              >
                <Icon size={17} strokeWidth={1.8} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="connection-line"><span className="status-dot" />{isLoading ? "Loading local database" : "Local database"}</div>
          <HPCAccessCard
            access={hpcAccess}
            leaseActive={hpcLeaseActive}
            secondsRemaining={hpcSecondsRemaining}
            busy={hpcAccessBusy}
            disabled={isLoading}
            workerStatus={hpcWorkerStatus}
            workerStatusError={hpcWorkerStatusError}
            provisioning={hpcProvisioning}
            provisioningError={hpcProvisioningError}
            onConnect={() => void handleHpcConnect()}
            onDisconnect={() => void handleHpcDisconnect()}
            onInitialize={() => void handleHpcInitialize()}
            onRefreshWorkerStatus={() => void refreshHpcWorkerStatus().catch(() => undefined)}
          />
          <div className="sidebar-version">SPI · Local workspace</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <ChevronRight size={14} />
            {activeProject ? (
              <><span className="breadcrumb-muted">Projects</span><ChevronRight size={14} /><strong>{activeProject.name}</strong></>
            ) : <strong>{page}</strong>}
          </div>
          <div className="topbar-right">
            <span className="environment-label">LOCAL · SQLITE</span>
            <span className="auth-username">{authUser.username}</span>
            <div className="avatar">{authUser.username.slice(0, 1).toUpperCase()}</div>
            <button className="secondary-button auth-logout-button" onClick={() => void handleLogout()} title="Sign out">
              <LogOut size={14} />Sign out
            </button>
          </div>
        </header>

        <div className="page-content">
          {isLoading ? (
            <div className="placeholder-panel"><div className="empty-icon"><Database size={25} /></div><h2>Loading SPI workspace</h2><p>Reading projects and cluster configurations from the local database.</p></div>
          ) : workspaceError ? (
            <div className="placeholder-panel" role="alert">
              <div className="empty-icon"><Database size={25} /></div>
              <h2>Could not load SPI workspace</h2>
              <p>{workspaceError}</p>
              <button className="primary-button" onClick={() => void loadWorkspace()} disabled={isLoading}>
                Retry workspace loading
              </button>
              <button className="secondary-button" onClick={() => void handleLogout()}>
                Sign out
              </button>
            </div>
          ) : activeProject ? (
            <ProjectWorkspace
              project={activeProject}
              clusterConfigs={clusterConfigs}
              hpcAccessConnected={hpcLeaseActive}
              hpcWorkersReady={Boolean(hpcWorkerStatus?.ready)}
              onBack={() => setActiveProjectId(null)}
              onUpdate={updateProject}
              onNotice={showNotice}
            />
          ) : page === "Projects" ? (
            <ProjectsPage projects={projects} onOpen={openProject} onCreate={createProject} />
          ) : page === "HPC Connections" ? (
            <HPCConnectionsPage onConnect={() => void handleHpcConnect()} connectedProfileId={hpcLeaseActive ? hpcAccess?.profileId ?? null : null} />
          ) : page === "Cluster Configurations" ? (
            <ClusterConfigurationsPage configs={clusterConfigs} onChange={updateClusterConfigs} />
          ) : page === "Data Assets" ? (
            <DataAssetsPage />
          ) : null}
        </div>
      </main>

      <PassphraseModal
        key={passphraseModalOpen ? "hpc-passphrase-open" : "hpc-passphrase-closed"}
        open={passphraseModalOpen}
        busy={hpcAccessBusy}
        error={passphraseError}
        profileName={passphraseProfileName ?? hpcAccess?.profileName}
        onCancel={() => { setPassphraseModalOpen(false); setPassphraseError(""); setPassphraseProfileName(null); setPassphraseProfileId(null); }}
        onSubmit={(value) => void handleHpcPassphraseSubmit(value)}
      />

      {notice && (
        <div className="toast" role="status">
          <span>{notice}</span>
          <button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={15} /></button>
        </div>
      )}
    </div>
  );
}

export default App;
