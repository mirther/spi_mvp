import { apiRequest } from "../../shared/api/client";
import type { HPCAccessState } from "../../shared/types";

export type PassphraseRequiredResult = {
  state: "passphrase_required";
  connected: false;
  message: string;
  profileId: string;
  profileName: string;
};

export type HPCConnectResult = HPCAccessState | PassphraseRequiredResult;

export function getHpcAccessState(): Promise<HPCAccessState> {
  return apiRequest<HPCAccessState>("/api/hpc/access");
}

export function requestHpcConnection(): Promise<HPCConnectResult> {
  return apiRequest<HPCConnectResult>("/api/hpc/access/connect", {
    method: "POST",
  });
}

export function submitHpcPassphrase(passphrase: string, profileId: string): Promise<HPCAccessState> {
  return apiRequest<HPCAccessState>("/api/hpc/access/connect", {
    method: "POST",
    body: JSON.stringify({ passphrase, profile_id: profileId }),
  });
}

export function disconnectHpcAccess(): Promise<HPCAccessState> {
  return apiRequest<HPCAccessState>("/api/hpc/access/disconnect", {
    method: "POST",
  });
}


export type HPCWorkerStatus = {
  state: "ready" | "not_initialized" | "incomplete";
  ready: boolean;
  remoteRoot: string;
  pythonPath: string;
  runnerPath: string;
  missing: string[];
  checks: Record<string, string>;
};

export type HPCInitializeResult = {
  initialized: boolean;
  alreadyInitialized: boolean;
  remoteRoot: string;
  packageSha256?: string;
  cleanupWarning?: string;
  status: HPCWorkerStatus;
};

export function getHpcWorkerStatus(): Promise<HPCWorkerStatus> {
  return apiRequest<HPCWorkerStatus>("/api/hpc/worker");
}

export function initializeHpcEnvironment(): Promise<HPCInitializeResult> {
  return apiRequest<HPCInitializeResult>("/api/hpc/initialize", {
    method: "POST",
  });
}
