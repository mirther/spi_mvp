import { useState } from "react";
import { ChevronRight, FolderKanban, Plus } from "lucide-react";
import type { Project } from "../../shared/types";
import Modal from "../../shared/components/Modal";

function ProjectsPage({
  projects,
  onOpen,
  onCreate,
}: {
  projects: Project[];
  onOpen: (id: string) => void;
  onCreate: (name: string, description: string) => Promise<void>;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);

  const createProject = async () => {
    if (!name.trim() || creating) return;
    setCreating(true);
    setCreateError("");
    try {
      await onCreate(name.trim(), description.trim());
      setName("");
      setDescription("");
      setCreateOpen(false);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Could not create project.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">WORKSPACE</div>
          <h1>Projects</h1>
          <p className="page-description">Create a project or continue working on an existing seismic workflow.</p>
        </div>
        <button className="primary-button" onClick={() => setCreateOpen(true)}><Plus size={16} />New project</button>
      </div>

      {projects.length === 0 ? (
        <div className="empty-projects">
          <div className="empty-icon"><FolderKanban size={27} /></div>
          <h2>No projects yet</h2>
          <p>Projects contain your pipeline workspace, module configurations, and execution history.</p>
          <button className="primary-button" onClick={() => setCreateOpen(true)}><Plus size={16} />Create your first project</button>
        </div>
      ) : (
        <div className="project-grid">
          {projects.map((project) => (
            <button className="project-card" key={project.id} onClick={() => onOpen(project.id)}>
              <div className="project-card-top"><div className="project-card-icon"><FolderKanban size={19} /></div><ChevronRight size={17} className="muted-icon" /></div>
              <h2>{project.name}</h2>
              <p>{project.description || "No description provided."}</p>
              <div className="project-card-meta"><span>{project.nodes.length} modules</span><span>{project.runs.length} runs</span></div>
            </button>
          ))}
        </div>
      )}

      {createOpen && (
        <Modal title="Create project" eyebrow="NEW PROJECT" onClose={() => setCreateOpen(false)}>
          <div className="form-field">
            <label htmlFor="project-name">Project name <span className="required">*</span></label>
            <input id="project-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. North Sea Survey" onKeyDown={(event) => { if (event.key === "Enter") createProject(); }} />
          </div>
          <div className="form-field">
            <label htmlFor="project-description">Description</label>
            <textarea id="project-description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional project description" />
          </div>
          {createError && <div className="form-error">{createError}</div>}
          <div className="modal-actions">
            <button className="secondary-button" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button className="primary-button" disabled={!name.trim() || creating} onClick={() => void createProject()}>{creating ? "Creating…" : "Create project"}</button>
          </div>
        </Modal>
      )}
    </>
  );
}

export default ProjectsPage;
