import { apiRequest } from "./client";
import type { ClusterConfig, Project } from "../types";

export async function fetchWorkspaceData(defaultConfigs: ClusterConfig[] = []): Promise<{ projects: Project[]; configs: ClusterConfig[] }> {
  const [projects, savedConfigs] = await Promise.all([
    apiRequest<Project[]>("/api/projects"),
    apiRequest<ClusterConfig[]>("/api/cluster-configurations"),
  ]);

  let configs = savedConfigs;
  if (configs.length === 0 && defaultConfigs.length > 0) {
    configs = await apiRequest<ClusterConfig[]>("/api/cluster-configurations", {
      method: "PUT",
      body: JSON.stringify(defaultConfigs),
    });
  }
  return { projects, configs };
}
