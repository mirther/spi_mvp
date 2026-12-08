export type Page = "Projects" | "Data Assets" | "HPC Connections" | "Cluster Configurations";

export type ModuleParameter = {
  name: string;
  label: string;
  type: string;
  required: boolean;
  description: string;
};

export type ModuleDefinition = {
  id: string;
  name: string;
  category: string;
  description: string;
  inputs: string[];
  outputs: string[];
  parameters: ModuleParameter[];
};

export type PipelineNode = {
  id: string;
  moduleId: string;
  x: number;
  y: number;
  parameters: Record<string, string>;
};

export type PipelineConnection = {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
};

export type RunRecord = {
  id: string;
  name: string;
  status: "Queued" | "Running" | "Completed" | "Failed" | "Cancelled";
  startedAt: string;
  stdout?: string;
  stderr?: string;
  slurmJobId?: string;
  submissionError?: string;
};

export type Project = {
  id: string;
  name: string;
  description: string;
  nodes: PipelineNode[];
  connections: PipelineConnection[];
  executionOrder?: string[];
  clusterConfigId: string;
  runs: RunRecord[];
};

export type HPCDataFile = {
  fileName: string;
  relativePath: string;
  sizeBytes: number;
};

export type ClusterConfig = {
  id: string;
  name: string;
  jobName: string;
  partition: string;
  nodes: number;
  tasks: number;
  cpus: number;
  time: string;
  memory: string;
};

export interface AuthUser {
  id: string;
  username: string;
}

export type HPCAccessState = {
  state: "connected" | "expired" | "disconnected";
  connected: boolean;
  connectedAt: string | null;
  expiresAt: string | null;
  remainingSeconds: number;
  leaseMinutes: number;
  profileId?: string | null;
  profileName?: string | null;
};
