import { useState } from "react";
import { Check, Clock3, Cpu, HardDrive, Plus, Server, Terminal, Trash2 } from "lucide-react";
import type { ClusterConfig } from "../../shared/types";
import { makeId } from "../../shared/utils/makeId";
import Modal from "../../shared/components/Modal";

function ClusterConfigurationsPage({ configs, onChange }: { configs: ClusterConfig[]; onChange: (configs: ClusterConfig[]) => void }) {
  const emptyConfig: Omit<ClusterConfig, "id"> = {
    name: "", jobName: "spi_job", partition: "", nodes: 1, tasks: 1, cpus: 1, time: "01:00:00", memory: "4G",
  };
  const [editing, setEditing] = useState<ClusterConfig | null>(null);
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [draft, setDraft] = useState<Omit<ClusterConfig, "id">>(emptyConfig);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const startNew = () => { setEditing(null); setDraft({ ...emptyConfig }); setConfigModalOpen(true); };
  const startEdit = (config: ClusterConfig) => { setEditing(config); setDraft({ ...config }); setConfigModalOpen(true); };
  const save = () => {
    if (!draft.name.trim() || !draft.partition.trim()) return;
    if (editing) onChange(configs.map((config) => config.id === editing.id ? { ...draft, id: editing.id } : config));
    else onChange([...configs, { ...draft, id: makeId() }]);
    setEditing(null);
    setConfigModalOpen(false);
  };
  const setField = <K extends keyof typeof draft,>(key: K, value: (typeof draft)[K]) => setDraft((current) => ({ ...current, [key]: value }));

  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">COMPUTE RESOURCES</div><h1>Cluster Configurations</h1><p className="page-description">Manage reusable SLURM resource profiles for project executions.</p></div>
        <button className="primary-button" onClick={startNew}><Plus size={16} />New configuration</button>
      </div>
      {configs.length === 0 ? <div className="empty-projects compact-empty"><div className="empty-icon"><Server size={25} /></div><h2>No cluster configurations</h2><p>Create a configuration to define the SLURM resources used by your jobs.</p><button className="primary-button" onClick={startNew}><Plus size={15} />Create configuration</button></div> : (
        <div className="config-grid">{configs.map((config) => <div className="config-card" key={config.id}><div className="config-card-top"><div className="config-icon"><Server size={19} /></div><button className="text-button" onClick={() => startEdit(config)}>Edit</button></div><h2>{config.name}</h2><div className="partition-label">{config.partition}</div><div className="config-specs"><span><Cpu size={14} />{config.cpus} CPUs</span><span><HardDrive size={14} />{config.memory} RAM</span><span><Clock3 size={14} />{config.time}</span></div><div className="config-card-footer"><span>{config.nodes} node · {config.tasks} task</span><button className="icon-button danger-hover" aria-label={`Delete ${config.name}`} onClick={() => setConfirmDeleteId(config.id)}><Trash2 size={15} /></button></div></div>)}</div>
      )}

      {configModalOpen && (
        <Modal title={editing ? "Edit configuration" : "New cluster configuration"} eyebrow="SLURM PROFILE" onClose={() => { setEditing(null); setDraft({ ...emptyConfig }); setConfigModalOpen(false); }} wide>
          <div className="config-form-grid">
            <ConfigInput label="Configuration name" value={draft.name} onChange={(value) => setField("name", value)} placeholder="e.g. A100 Large" />
            <ConfigInput label="SLURM job name (-J)" value={draft.jobName} onChange={(value) => setField("jobName", value)} />
            <ConfigInput label="Partition (-p)" value={draft.partition} onChange={(value) => setField("partition", value)} placeholder="e.g. a100serv" />
            <ConfigInput label="Time limit (-t)" value={draft.time} onChange={(value) => setField("time", value)} placeholder="12:00:00" />
            <ConfigNumber label="Nodes (-N)" value={draft.nodes} onChange={(value) => setField("nodes", value)} />
            <ConfigNumber label="Tasks (-n)" value={draft.tasks} onChange={(value) => setField("tasks", value)} />
            <ConfigNumber label="CPUs per task (-c)" value={draft.cpus} onChange={(value) => setField("cpus", value)} />
            <ConfigInput label="Memory (--mem)" value={draft.memory} onChange={(value) => setField("memory", value)} placeholder="300G" />
          </div>
          <div className="slurm-preview"><div className="code-panel-heading"><Terminal size={14} />GENERATED SBATCH DIRECTIVES</div><pre>{`#SBATCH -J ${draft.jobName}\n#SBATCH -p ${draft.partition}\n#SBATCH -N ${draft.nodes}\n#SBATCH -n ${draft.tasks}\n#SBATCH -c ${draft.cpus}\n#SBATCH -t ${draft.time}\n#SBATCH --mem=${draft.memory}`}</pre><div className="code-panel-note">SPI assigns --output and --error automatically for every run: projects/&lt;project_id&gt;/&lt;run_id&gt;/stdout-%j.log and stderr-%j.log. These paths cannot be changed in cluster configurations.</div></div>
          <div className="modal-actions"><button className="secondary-button" onClick={() => { setEditing(null); setDraft({ ...emptyConfig }); setConfigModalOpen(false); }}>Cancel</button><button className="primary-button" disabled={!draft.name.trim() || !draft.partition.trim()} onClick={save}><Check size={15} />Save configuration</button></div>
        </Modal>
      )}

      {confirmDeleteId && <Modal title="Delete configuration?" eyebrow="CONFIRM ACTION" onClose={() => setConfirmDeleteId(null)}><p className="modal-intro">This removes the configuration from the local interface. Projects currently referring to it will need another profile selected.</p><div className="modal-actions"><button className="secondary-button" onClick={() => setConfirmDeleteId(null)}>Cancel</button><button className="danger-button" onClick={() => { onChange(configs.filter((config) => config.id !== confirmDeleteId)); setConfirmDeleteId(null); }}>Delete configuration</button></div></Modal>}
    </>
  );
}

function ConfigInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <div className="form-field"><label>{label}</label><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></div>;
}

function ConfigNumber({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <div className="form-field"><label>{label}</label><input type="number" min={1} value={value} onChange={(event) => onChange(Math.max(1, Number(event.target.value)))} /></div>;
}

export default ClusterConfigurationsPage;
