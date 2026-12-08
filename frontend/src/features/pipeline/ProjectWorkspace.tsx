import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowLeft, ArrowRight, ChevronDown, Clock3, FileInput, FileOutput,
  History, Layers, Play, Search, Server, Settings, Trash2, Workflow,
} from "lucide-react";
import type { ClusterConfig, ModuleDefinition, Project, RunRecord, PipelineNode } from "../../shared/types";
import { apiRequest } from "../../shared/api/client";
import { makeId } from "../../shared/utils/makeId";
import { moduleDefinitions } from "./moduleCatalog";
import {
  PIPELINE_NODE_HEIGHT, PIPELINE_NODE_WIDTH, draftConnectionPath, getOperationOrder,
  nodeConnectionPath, wouldCreateCycle,
} from "./graph";
import type { DraftConnection, GraphContextMenu, GraphInteraction, GraphPoint } from "./graph";
import ModuleParameterModal from "./ModuleParameterModal";
import RunHistoryPanel from "../runs/RunHistoryPanel";

function ProjectWorkspace({
  project,
  clusterConfigs,
  hpcAccessConnected,
  hpcWorkersReady,
  onBack,
  onUpdate,
  onNotice,
}: {
  project: Project;
  clusterConfigs: ClusterConfig[];
  hpcAccessConnected: boolean;
  hpcWorkersReady: boolean;
  onBack: () => void;
  onUpdate: (project: Project) => void;
  onNotice: (message: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<GraphContextMenu | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [runSubmitting, setRunSubmitting] = useState(false);
  const [draftConnection, setDraftConnection] = useState<DraftConnection | null>(null);
  const [canvasViewport, setCanvasViewport] = useState({ width: 800, height: 480 });
  const canvasRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<GraphInteraction | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setCanvasViewport((current) => (
        Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1
          ? current
          : { width, height }
      ));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // Fallback keeps older in-memory project objects usable if they predate connections.
  const connections = useMemo(() => project.connections ?? [], [project.connections]);
  const operationOrder = useMemo(
    () => getOperationOrder(project.nodes, connections),
    [project.nodes, connections],
  );

  const filteredModules = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return moduleDefinitions;
    return moduleDefinitions.filter((module) =>
      `${module.name} ${module.description} ${module.id}`.toLowerCase().includes(term),
    );
  }, [search]);

  const selectedNode = project.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const editingNode = project.nodes.find((node) => node.id === editingNodeId) ?? null;
  const editingModule = editingNode ? moduleDefinitions.find((module) => module.id === editingNode.moduleId) ?? null : null;
  const selectedCluster = clusterConfigs.find((config) => config.id === project.clusterConfigId) ?? null;
  const latestRun = project.runs[0] ?? null;

  const launchRunAll = async () => {
    if (!hpcAccessConnected) {
      onNotice("Connect to HPC before submitting a pipeline.");
      return;
    }
    if (!hpcWorkersReady) {
      onNotice("Initialize the HPC processing environment before submitting a pipeline.");
      return;
    }
    if (runSubmitting) return;
    setRunSubmitting(true);
    try {
      // Flush the latest debounced graph snapshot before the backend reads SQLite for Run All.
      await apiRequest<Project>(`/api/projects/${encodeURIComponent(project.id)}`, {
        method: "PUT",
        body: JSON.stringify(project),
      });
      const run = await apiRequest<RunRecord>(
        `/api/projects/${encodeURIComponent(project.id)}/runs`,
        { method: "POST" },
      );
      onUpdate({ ...project, runs: [run, ...project.runs.filter((item) => item.id !== run.id)] });
      setHistoryOpen(true);
      onNotice(`Run submitted to SLURM. Job ID: ${run.slurmJobId ?? "pending"}.`);
    } catch (error) {
      // A submission error is also recorded in the backend run history when a run row exists.
      try {
        const refreshed = await apiRequest<Project>(`/api/projects/${encodeURIComponent(project.id)}`);
        onUpdate(refreshed);
      } catch {
        // Keep the original submission error as the visible message.
      }
      onNotice(error instanceof Error ? error.message : "Could not submit Run All.");
    } finally {
      setRunSubmitting(false);
    }
  };

  const clearRunHistory = async () => {
    try {
      await apiRequest<void>(`/api/projects/${encodeURIComponent(project.id)}/runs`, { method: "DELETE" });
      onUpdate({ ...project, runs: [] });
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Could not clear run history.");
    }
  };

  const addModule = (module: ModuleDefinition) => {
    const canvasWidth = canvasRef.current?.clientWidth ?? 980;
    const columns = Math.max(1, Math.floor((canvasWidth - 48) / 245));
    const column = project.nodes.length % columns;
    const row = Math.floor(project.nodes.length / columns);
    const node: PipelineNode = {
      id: makeId(),
      moduleId: module.id,
      x: 24 + column * 245,
      y: 40 + row * 145,
      parameters: {},
    };
    onUpdate({ ...project, nodes: [...project.nodes, node], connections });
    setSelectedNodeId(node.id);
    setSearch("");
    setSuggestionsOpen(false);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!suggestionsOpen || filteredModules.length === 0) {
      if (event.key === "Enter" && filteredModules.length > 0) addModule(filteredModules[0]);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightedIndex((index) => (index + 1) % filteredModules.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedIndex((index) => (index - 1 + filteredModules.length) % filteredModules.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      addModule(filteredModules[highlightedIndex] ?? filteredModules[0]);
    } else if (event.key === "Escape") {
      setSuggestionsOpen(false);
    }
  };

  const canvasPoint = (event: ReactPointerEvent<HTMLDivElement>): GraphPoint => {
    const bounds = canvasRef.current!.getBoundingClientRect();
    return {
      x: event.clientX - bounds.left + canvasRef.current!.scrollLeft,
      y: event.clientY - bounds.top + canvasRef.current!.scrollTop,
    };
  };

  const showGraphContextMenu = (kind: GraphContextMenu["kind"], id: string, point: GraphPoint) => {
    const canvas = canvasRef.current;
    const menuWidth = 176;
    const menuHeight = kind === "node" ? 104 : 70;
    const minX = (canvas?.scrollLeft ?? 0) + 8;
    const minY = (canvas?.scrollTop ?? 0) + 8;
    const maxX = Math.max(minX, (canvas?.scrollLeft ?? 0) + (canvas?.clientWidth ?? 900) - menuWidth - 8);
    const maxY = Math.max(minY, (canvas?.scrollTop ?? 0) + (canvas?.clientHeight ?? 500) - menuHeight - 8);
    setContextMenu({
      kind,
      id,
      x: Math.max(minX, Math.min(point.x, maxX)),
      y: Math.max(minY, Math.min(point.y, maxY)),
    });
  };

  const removeNodeById = (nodeId: string) => {
    onUpdate({
      ...project,
      nodes: project.nodes.filter((node) => node.id !== nodeId),
      connections: connections.filter((connection) =>
        connection.sourceNodeId !== nodeId && connection.targetNodeId !== nodeId,
      ),
    });
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    setContextMenu(null);
  };

  const removeConnectionById = (connectionId: string) => {
    onUpdate({
      ...project,
      connections: connections.filter((connection) => connection.id !== connectionId),
    });
    if (selectedConnectionId === connectionId) setSelectedConnectionId(null);
    setContextMenu(null);
  };

  const editNodeById = (nodeId: string) => {
    setEditingNodeId(nodeId);
    setSelectedNodeId(nodeId);
    setSelectedConnectionId(null);
    setContextMenu(null);
  };

  const handleCanvasKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest(".graph-context-menu")) return;

    if (event.key === "Escape") {
      setContextMenu(null);
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      if (selectedNodeId) {
        event.preventDefault();
        removeNodeById(selectedNodeId);
      } else if (selectedConnectionId) {
        event.preventDefault();
        removeConnectionById(selectedConnectionId);
      }
      return;
    }

    if (event.key === "Enter" && selectedNodeId) {
      event.preventDefault();
      editNodeById(selectedNodeId);
    }
  };

  const handleProjectPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (target.closest(".graph-context-menu")) return;
    if (target.closest(".pipeline-node, .pipeline-connection-hitarea")) return;
    setContextMenu(null);
  };

  const moveNode = (nodeId: string, x: number, y: number) => {
    onUpdate({
      ...project,
      nodes: project.nodes.map((node) => node.id === nodeId ? { ...node, x, y } : node),
      connections,
    });
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (target.closest(".graph-context-menu")) return;

    const point = canvasPoint(event);
    const connectionPathElement = target.closest<SVGPathElement>(".pipeline-connection-hitarea");
    if (connectionPathElement) {
      const connectionId = connectionPathElement.dataset.connectionId;
      if (connectionId) {
        interactionRef.current = null;
        setDraftConnection(null);
        setSelectedNodeId(null);
        setSelectedConnectionId(connectionId);
        showGraphContextMenu("connection", connectionId, point);
        canvasRef.current?.focus({ preventScroll: true });
      }
      return;
    }

    const connector = target.closest<HTMLButtonElement>(".node-connector");
    if (connector) {
      const sourceNodeId = connector.dataset.nodeId;
      if (!sourceNodeId) return;
      setContextMenu(null);
      setSelectedNodeId(null);
      setSelectedConnectionId(null);
      interactionRef.current = { kind: "connect", sourceNodeId };
      setDraftConnection({ sourceNodeId, pointer: point });
      canvasRef.current?.setPointerCapture(event.pointerId);
      return;
    }

    const nodeElement = target.closest<HTMLElement>(".pipeline-node");
    if (nodeElement) {
      const nodeId = nodeElement.dataset.nodeId;
      const node = project.nodes.find((item) => item.id === nodeId);
      if (!nodeId || !node) return;
      setContextMenu(null);
      setSelectedNodeId(nodeId);
      setSelectedConnectionId(null);
      interactionRef.current = {
        kind: "move",
        nodeId,
        offsetX: point.x - node.x,
        offsetY: point.y - node.y,
        pointerStart: point,
        moved: false,
      };
      canvasRef.current?.focus({ preventScroll: true });
      canvasRef.current?.setPointerCapture(event.pointerId);
      return;
    }

    interactionRef.current = null;
    setContextMenu(null);
    setSelectedNodeId(null);
    setSelectedConnectionId(null);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const interaction = interactionRef.current;
    if (!interaction) return;
    const point = canvasPoint(event);

    if (interaction.kind === "connect") {
      setDraftConnection({ sourceNodeId: interaction.sourceNodeId, pointer: point });
      return;
    }

    const movement = Math.hypot(
      point.x - interaction.pointerStart.x,
      point.y - interaction.pointerStart.y,
    );
    if (!interaction.moved && movement > 4) {
      interaction.moved = true;
      setContextMenu(null);
    }

    if (interaction.moved) {
      moveNode(
        interaction.nodeId,
        Math.max(12, point.x - interaction.offsetX),
        Math.max(12, point.y - interaction.offsetY),
      );
    }
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const interaction = interactionRef.current;
    const point = canvasPoint(event);

    if (interaction?.kind === "connect") {
      const target = [...project.nodes].reverse().find((node) =>
        node.id !== interaction.sourceNodeId &&
        point.x >= node.x && point.x <= node.x + PIPELINE_NODE_WIDTH &&
        point.y >= node.y && point.y <= node.y + PIPELINE_NODE_HEIGHT,
      );

      if (target) {
        const alreadyConnected = connections.some((connection) =>
          connection.sourceNodeId === interaction.sourceNodeId &&
          connection.targetNodeId === target.id,
        );
        if (!alreadyConnected && wouldCreateCycle(connections, interaction.sourceNodeId, target.id)) {
          onNotice("That connection would create a cycle. Pipeline execution must flow without loops.");
        } else if (!alreadyConnected) {
          onUpdate({
            ...project,
            connections: [
              ...connections,
              { id: makeId(), sourceNodeId: interaction.sourceNodeId, targetNodeId: target.id },
            ],
          });
        }
      }
    } else if (interaction?.kind === "move" && !interaction.moved) {
      // A pointer press and release without a real drag is a node selection.
      // The small action menu opens beside the selected bubble.
      showGraphContextMenu("node", interaction.nodeId, point);
    }

    interactionRef.current = null;
    setDraftConnection(null);
    const canvas = canvasRef.current;
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };

  const handleCanvasPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    interactionRef.current = null;
    setDraftConnection(null);
    const canvas = canvasRef.current;
    if (canvas?.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };

  const saveParameters = (nodeId: string, parameters: Record<string, string>) => {
    onUpdate({
      ...project,
      nodes: project.nodes.map((node) => node.id === nodeId ? { ...node, parameters } : node),
      connections,
    });
    setEditingNodeId(null);
    setSelectedNodeId(nodeId);
  };

  const removeSelectedNode = () => {
    if (!selectedNode) return;
    removeNodeById(selectedNode.id);
  };

  const updateCluster = (clusterConfigId: string) => onUpdate({ ...project, clusterConfigId, connections });

  const rightEdge = Math.max(
    canvasViewport.width,
    ...project.nodes.map((node) => node.x + PIPELINE_NODE_WIDTH + 64),
    800,
  );
  const bottomEdge = Math.max(
    canvasViewport.height,
    ...project.nodes.map((node) => node.y + PIPELINE_NODE_HEIGHT + 64),
    480,
  );

  return (
    <div className="project-environment" onPointerDown={handleProjectPointerDown}>
      <div className="project-workspace-header">
        <div className="project-heading-left">
          <button className="back-link" onClick={onBack}><ArrowLeft size={15} />Projects</button>
          <div className="project-name-line"><h1>{project.name}</h1><span className="module-count">{project.nodes.length} modules</span></div>
          {project.description && <p className="project-description">{project.description}</p>}
        </div>
        <div className="project-header-actions">
          <button className="secondary-button header-button" onClick={() => setHistoryOpen(true)}><History size={15} />Run history</button>
          <button
            className="primary-button"
            onClick={() => void launchRunAll()}
            disabled={runSubmitting || !hpcAccessConnected || !hpcWorkersReady}
            title={!hpcAccessConnected
              ? "Connect to HPC to submit this pipeline"
              : !hpcWorkersReady
                ? "Initialize the HPC processing environment first"
                : "Submit the complete pipeline to SLURM"}
          >
            <Play size={15} fill="currentColor" />{runSubmitting ? "Submitting…" : "Run All"}
          </button>
        </div>
      </div>

      <div className="module-search-wrap">
        <div className={`module-search ${suggestionsOpen ? "search-focused" : ""}`}>
          <Search size={17} />
          <input
            value={search}
            onChange={(event) => { setSearch(event.target.value); setSuggestionsOpen(true); setHighlightedIndex(0); }}
            onFocus={() => setSuggestionsOpen(true)}
            onKeyDown={handleSearchKeyDown}
            onBlur={() => window.setTimeout(() => setSuggestionsOpen(false), 140)}
            placeholder="Search modules to add to this pipeline..."
            aria-label="Search modules"
            aria-expanded={suggestionsOpen}
          />
          <kbd>↑↓</kbd><kbd>ENTER</kbd>
        </div>
        {suggestionsOpen && (
          <div className="module-suggestions">
            <div className="suggestion-heading">{search.trim() ? "MATCHING MODULES" : "AVAILABLE MODULES"}</div>
            {filteredModules.length ? filteredModules.map((module, index) => (
              <button
                key={module.id}
                className={`suggestion-item ${index === highlightedIndex ? "highlighted" : ""}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => addModule(module)}
              >
                <span className="suggestion-icon">{module.id === "segyin" ? <FileInput size={17} /> : <FileOutput size={17} />}</span>
                <span className="suggestion-copy"><strong>{module.name}</strong><small>{module.description}</small></span>
                <span className="suggestion-category">{module.category}</span>
                <ArrowRight size={15} className="suggestion-arrow" />
              </button>
            )) : <div className="no-suggestions">No matching modules.</div>}
          </div>
        )}
      </div>

      <div className="canvas-heading">
        <span>PIPELINE WORKSPACE</span>
        <span>Select a bubble for actions · Enter to edit · Delete to remove · Drag connector dots to connect</span>
      </div>
      <div
        className="pipeline-canvas"
        ref={canvasRef}
        tabIndex={0}
        aria-label="Pipeline graph. Select a module to open its actions. Use Enter to edit and Delete to remove."
        onKeyDown={handleCanvasKeyDown}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerCancel}
      >
        <svg
          className="pipeline-connections"
          width={rightEdge}
          height={bottomEdge}
          viewBox={`0 0 ${rightEdge} ${bottomEdge}`}
          aria-hidden="true"
        >
          <defs>
            <marker id="pipeline-connection-arrow" markerWidth="9" markerHeight="9" refX="7.5" refY="4" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L8,4 L0,8 Z" />
            </marker>
          </defs>
          {connections.map((connection) => {
            const source = project.nodes.find((node) => node.id === connection.sourceNodeId);
            const target = project.nodes.find((node) => node.id === connection.targetNodeId);
            if (!source || !target) return null;
            const path = nodeConnectionPath(source, target);
            const selected = selectedConnectionId === connection.id;
            return (
              <g key={connection.id}>
                <path
                  className="pipeline-connection-hitarea"
                  data-connection-id={connection.id}
                  d={path}
                />
                <path
                  className={`pipeline-connection ${selected ? "connection-selected" : ""}`}
                  d={path}
                  markerEnd="url(#pipeline-connection-arrow)"
                />
              </g>
            );
          })}
          {draftConnection && (() => {
            const source = project.nodes.find((node) => node.id === draftConnection.sourceNodeId);
            if (!source) return null;
            return <path className="pipeline-connection pipeline-connection-draft" d={draftConnectionPath(source, draftConnection.pointer)} />;
          })()}
        </svg>

        {project.nodes.length === 0 ? (
          <div className="canvas-empty-state">
            <div className="canvas-empty-icon"><Workflow size={25} /></div>
            <h2>Your pipeline starts here</h2>
            <p>Search for a module above and select it to add it to this workspace.</p>
            <div className="canvas-hint"><Search size={13} />Try searching for <strong>SEGYIN</strong></div>
          </div>
        ) : project.nodes.map((node, index) => {
          const module = moduleDefinitions.find((item) => item.id === node.moduleId);
          if (!module) return null;
          const configured = module.parameters.every((parameter) => !parameter.required || Boolean(node.parameters[parameter.name]?.trim()));
          const selected = selectedNodeId === node.id;
          return (
            <div
              key={node.id}
              data-node-id={node.id}
              className={`pipeline-node ${selected ? "node-selected" : ""}`}
              style={{ left: node.x, top: node.y }}
              onDoubleClick={(event) => { event.stopPropagation(); editNodeById(node.id); }}
              title="Click for actions · Drag to move · Double-click or press Enter to edit"
            >
              <div className="node-index">{String(operationOrder.get(node.id) ?? index + 1).padStart(2, "0")}</div>
              <div className="node-icon">{module.id === "segyin" ? <FileInput size={19} /> : <FileOutput size={19} />}</div>
              <div className="node-main"><strong>{module.name}</strong><span>{configured ? "Configured" : "Needs configuration"}</span></div>
              <span className={`node-status ${configured ? "is-configured" : "is-pending"}`} />
              <button
                type="button"
                className="node-connector"
                data-node-id={node.id}
                aria-label={`Start a connection from ${module.name}`}
                title="Hold and drag to another module"
                onClick={(event) => event.stopPropagation()}
              />
            </div>
          );
        })}

        {contextMenu && (
          <div
            className="graph-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="graph-context-menu-heading">
              {contextMenu.kind === "node" ? "MODULE ACTIONS" : "CONNECTION ACTIONS"}
            </div>
            {contextMenu.kind === "node" ? (
              <>
                <button
                  type="button"
                  className="graph-context-menu-item"
                  onClick={() => editNodeById(contextMenu.id)}
                >
                  <Settings size={14} />Edit module <span>Enter</span>
                </button>
                <button
                  type="button"
                  className="graph-context-menu-item graph-context-menu-danger"
                  onClick={() => removeNodeById(contextMenu.id)}
                >
                  <Trash2 size={14} />Delete module <span>Del</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="graph-context-menu-item graph-context-menu-danger"
                onClick={() => removeConnectionById(contextMenu.id)}
              >
                <Trash2 size={14} />Delete connection
              </button>
            )}
          </div>
        )}
      </div>

      {selectedNode && (
        <div className="selection-bar">
          <div className="selection-info">
            <div className="selection-icon">{selectedNode.moduleId === "segyin" ? <FileInput size={17} /> : <FileOutput size={17} />}</div>
            <div><strong>{moduleDefinitions.find((module) => module.id === selectedNode.moduleId)?.name}</strong><span>Selected module</span></div>
          </div>
          <div className="selection-controls">
            <button className="secondary-button compact-button" onClick={() => setEditingNodeId(selectedNode.id)}>Configure</button>
            <button className="secondary-button compact-button" onClick={() => onNotice("Run Cell is a UI placeholder. Execution and upstream dependency handling will be connected next.")}><Play size={14} />Run Cell</button>
            <button className="icon-button danger-hover" aria-label="Remove module" title="Remove module" onClick={removeSelectedNode}><Trash2 size={16} /></button>
          </div>
        </div>
      )}

      <div className="workspace-footer">
        <div className="footer-left">
          <span><Layers size={13} />{project.nodes.length} modules in pipeline</span>
          <span><Workflow size={13} />{connections.length} connections</span>
          <span><Clock3 size={13} />{latestRun ? `Latest run: ${latestRun.status}` : "Execution not started"}</span>
        </div>
        <label className="cluster-picker"><Server size={14} /><span>Cluster</span>
          <select value={project.clusterConfigId} onChange={(event) => updateCluster(event.target.value)}>
            <option value="">Select configuration</option>
            {clusterConfigs.map((config) => <option key={config.id} value={config.id}>{config.name}</option>)}
          </select>
          <ChevronDown size={13} />
        </label>
        {selectedCluster && <span className="cluster-summary">{selectedCluster.partition} · {selectedCluster.cpus} CPUs · {selectedCluster.memory}</span>}
      </div>

      {editingNode && editingModule && (
        <ModuleParameterModal
          key={editingNode.id}
          module={editingModule}
          initialParameters={editingNode.parameters}
          onClose={() => setEditingNodeId(null)}
          onSave={(parameters) => saveParameters(editingNode.id, parameters)}
        />
      )}

      {historyOpen && <RunHistoryPanel projectId={project.id} runs={project.runs} onClose={() => setHistoryOpen(false)} onClear={clearRunHistory} />}
    </div>
  );
}

export default ProjectWorkspace;
