import type { PipelineConnection, PipelineNode } from "../../shared/types";

export const PIPELINE_NODE_WIDTH = 205;
export const PIPELINE_NODE_HEIGHT = 78;

export type GraphPoint = { x: number; y: number };
export type GraphInteraction =
  | {
      kind: "move";
      nodeId: string;
      offsetX: number;
      offsetY: number;
      pointerStart: GraphPoint;
      moved: boolean;
    }
  | { kind: "connect"; sourceNodeId: string };
export type DraftConnection = { sourceNodeId: string; pointer: GraphPoint };
export type GraphContextMenu = {
  kind: "node" | "connection";
  id: string;
  x: number;
  y: number;
};

function nodeCenter(node: PipelineNode): GraphPoint {
  return {
    x: node.x + PIPELINE_NODE_WIDTH / 2,
    y: node.y + PIPELINE_NODE_HEIGHT / 2,
  };
}

// Finds where a ray from a node centre intersects its rectangular outline.
function nodeOutlinePoint(node: PipelineNode, toward: GraphPoint): GraphPoint {
  const center = nodeCenter(node);
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (dx === 0 && dy === 0) return center;

  const scaleX = dx === 0 ? Number.POSITIVE_INFINITY : (PIPELINE_NODE_WIDTH / 2) / Math.abs(dx);
  const scaleY = dy === 0 ? Number.POSITIVE_INFINITY : (PIPELINE_NODE_HEIGHT / 2) / Math.abs(dy);
  const scale = Math.min(scaleX, scaleY);

  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

// The tangent points out through whichever side of the bubble the line reaches.
function nodeOutlineNormal(node: PipelineNode, toward: GraphPoint): GraphPoint {
  const center = nodeCenter(node);
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  const horizontalRatio = Math.abs(dx) / (PIPELINE_NODE_WIDTH / 2);
  const verticalRatio = Math.abs(dy) / (PIPELINE_NODE_HEIGHT / 2);

  if (horizontalRatio >= verticalRatio) {
    return { x: dx < 0 ? -1 : 1, y: 0 };
  }
  return { x: 0, y: dy < 0 ? -1 : 1 };
}

// Curve handles follow the actual departure and arrival sides instead of assuming
// that every connection travels from left to right.
function connectionPath(start: GraphPoint, end: GraphPoint, startNormal: GraphPoint, endNormal: GraphPoint): string {
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const handle = Math.min(132, distance * 0.4);
  const control1 = {
    x: start.x + startNormal.x * handle,
    y: start.y + startNormal.y * handle,
  };
  const control2 = {
    x: end.x + endNormal.x * handle,
    y: end.y + endNormal.y * handle,
  };
  return `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`;
}

export function nodeConnectionPath(source: PipelineNode, target: PipelineNode): string {
  const sourceCenter = nodeCenter(source);
  const targetCenter = nodeCenter(target);
  const start = nodeOutlinePoint(source, targetCenter);
  const finish = nodeOutlinePoint(target, sourceCenter);
  return connectionPath(
    start,
    finish,
    nodeOutlineNormal(source, targetCenter),
    nodeOutlineNormal(target, sourceCenter),
  );
}

export function draftConnectionPath(source: PipelineNode, pointer: GraphPoint): string {
  const start = nodeOutlinePoint(source, pointer);
  const towardPointer = nodeOutlineNormal(source, pointer);
  const dx = start.x - pointer.x;
  const dy = start.y - pointer.y;
  const length = Math.hypot(dx, dy) || 1;
  const endNormal = { x: dx / length, y: dy / length };
  return connectionPath(start, pointer, towardPointer, endNormal);
}

export function wouldCreateCycle(connections: PipelineConnection[], sourceNodeId: string, targetNodeId: string): boolean {
  // Adding source -> target is invalid if target can already reach source.
  const pending = [targetNodeId];
  const visited = new Set<string>();

  while (pending.length > 0) {
    const current = pending.pop()!;
    if (current === sourceNodeId) return true;
    if (visited.has(current)) continue;
    visited.add(current);

    for (const connection of connections) {
      if (connection.sourceNodeId === current) pending.push(connection.targetNodeId);
    }
  }

  return false;
}

// Keep this algorithm in sync with backend/app/services/pipeline_order.py.
// It gives every module a stable, dependency-respecting display number.
export function getOperationOrder(nodes: PipelineNode[], connections: PipelineConnection[]): Map<string, number> {
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();

  for (const node of nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const connection of connections) {
    if (!indegree.has(connection.sourceNodeId) || !indegree.has(connection.targetNodeId)) continue;
    outgoing.get(connection.sourceNodeId)!.push(connection.targetNodeId);
    indegree.set(connection.targetNodeId, indegree.get(connection.targetNodeId)! + 1);
  }

  // Initial ready nodes and newly ready nodes keep their stable insertion order.
  const ready = nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const orderedIds: string[] = [];

  for (let cursor = 0; cursor < ready.length; cursor += 1) {
    const current = ready[cursor];
    orderedIds.push(current);

    for (const target of outgoing.get(current) ?? []) {
      const remaining = indegree.get(target)! - 1;
      indegree.set(target, remaining);
      if (remaining === 0) ready.push(target);
    }
  }

  // A valid project is acyclic (the API enforces this when saving). Keep a
  // deterministic display fallback in case an older/corrupt snapshot is loaded.
  const orderedSet = new Set(orderedIds);
  for (const node of nodes) {
    if (!orderedSet.has(node.id)) orderedIds.push(node.id);
  }

  return new Map(orderedIds.map((id, index) => [id, index + 1]));
}
