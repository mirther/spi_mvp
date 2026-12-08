import { useEffect, useState, type FormEvent } from "react";
import { Check, Copy, Plus, RadioTower, Server, Trash2, X } from "lucide-react";
import { apiRequest } from "../../shared/api/client";

export type HPCConnectionProfile = {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  remoteRoot: string;
  privateKeyFile: string;
  publicKeyFile: string;
  knownHostsFile: string;
  leaseMinutes: number;
  selected: boolean;
  filesAvailable: boolean;
};

type ProfilesResponse = {
  profiles: HPCConnectionProfile[];
  selectedProfileId: string | null;
  maxLeaseMinutes: number;
  sshDirectoryLabel: string;
};

type Draft = {
  name: string;
  host: string;
  port: string;
  username: string;
  remoteRoot: string;
  privateKeyFile: string;
  publicKeyFile: string;
  knownHostsFile: string;
  leaseMinutes: string;
};

const emptyDraft: Draft = {
  name: "",
  host: "",
  port: "22",
  username: "",
  remoteRoot: "/home/your_username/spi",
  privateKeyFile: "spi_hpc",
  publicKeyFile: "spi_hpc.pub",
  knownHostsFile: "known_hosts",
  leaseMinutes: "120",
};

function toDraft(profile: HPCConnectionProfile): Draft {
  return {
    name: profile.name,
    host: profile.host,
    port: String(profile.port),
    username: profile.username,
    remoteRoot: profile.remoteRoot,
    privateKeyFile: profile.privateKeyFile,
    publicKeyFile: profile.publicKeyFile,
    knownHostsFile: profile.knownHostsFile,
    leaseMinutes: String(profile.leaseMinutes),
  };
}

function toPayload(draft: Draft) {
  return {
    name: draft.name.trim(),
    host: draft.host.trim(),
    port: Number(draft.port),
    username: draft.username.trim(),
    remote_root: draft.remoteRoot.trim(),
    private_key_file: draft.privateKeyFile.trim(),
    public_key_file: draft.publicKeyFile.trim(),
    known_hosts_file: draft.knownHostsFile.trim(),
    lease_minutes: Number(draft.leaseMinutes),
  };
}

type Props = {
  onConnect: () => void;
  connectedProfileId: string | null;
};

export default function HPCConnectionsPage({ onConnect, connectedProfileId }: Props) {
  const [data, setData] = useState<ProfilesResponse | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = async () => {
    const response = await apiRequest<ProfilesResponse>("/api/hpc/connections");
    setData(response);
  };

  useEffect(() => {
    let cancelled = false;
    apiRequest<ProfilesResponse>("/api/hpc/connections")
      .then((response) => { if (!cancelled) setData(response); })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load HPC connection profiles.");
      });
    return () => { cancelled = true; };
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setDraft({ ...emptyDraft, leaseMinutes: String(data?.maxLeaseMinutes ?? 120) });
    setError("");
    setShowEditor(true);
  };

  const openEdit = (profile: HPCConnectionProfile) => {
    setEditingId(profile.id);
    setDraft(toDraft(profile));
    setError("");
    setShowEditor(true);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = toPayload(draft);
      if (editingId) {
        await apiRequest(`/api/hpc/connections/${encodeURIComponent(editingId)}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setNotice("Connection profile updated.");
      } else {
        await apiRequest("/api/hpc/connections", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setNotice("Connection profile saved.");
      }
      setShowEditor(false);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this connection profile.");
    } finally {
      setBusy(false);
    }
  };

  const connectProfile = async (profile: HPCConnectionProfile) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!profile.selected) {
        await apiRequest(`/api/hpc/connections/${encodeURIComponent(profile.id)}/select`, { method: "POST" });
        await refresh();
      }
      setNotice(`Connecting to ${profile.name}…`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not select this HPC connection.");
      setBusy(false);
      return;
    }
    setBusy(false);
    onConnect();
  };

  const deleteProfile = async (profile: HPCConnectionProfile) => {
    if (!window.confirm(`Delete the saved connection “${profile.name}”?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/api/hpc/connections/${encodeURIComponent(profile.id)}`, { method: "DELETE" });
      await refresh();
      setNotice("Connection profile deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete the connection.");
    } finally {
      setBusy(false);
    }
  };

  const duplicateProfile = (profile: HPCConnectionProfile) => {
    setEditingId(null);
    setDraft({ ...toDraft(profile), name: `${profile.name} copy` });
    setError("");
    setShowEditor(true);
  };

  return (
    <section className="hpc-connections-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">REMOTE ENVIRONMENTS</div>
          <h1>HPC Connections</h1>
          <p className="page-description">Save cluster endpoints and SSH key-file selections. Only one profile can be active at a time in this MVP.</p>
        </div>
        <button className="primary-button" onClick={openCreate} disabled={busy}>
          <Plus size={14} /> Add connection
        </button>
      </div>

      {error && <div className="connection-message connection-message-error" role="alert">{error}</div>}
      {notice && <div className="connection-message connection-message-success" role="status">{notice}</div>}

      <div className="ssh-directory-note">
        <Server size={17} />
        <div><strong>Mounted SSH directory</strong><span>{data?.sshDirectoryLabel ?? "/run/spi-ssh"}. File paths below are relative to this directory.</span></div>
      </div>

      {!data ? (
        <div className="placeholder-panel"><h2>Loading connection profiles</h2><p>Reading saved HPC connections.</p></div>
      ) : data.profiles.length === 0 ? (
        <div className="empty-projects">
          <div className="empty-icon"><RadioTower size={25} /></div>
          <h2>No HPC connections saved</h2>
          <p>Create a connection profile with your cluster hostname, username, remote directory and SSH key filenames.</p>
          <button className="primary-button" onClick={openCreate}><Plus size={14} /> Add first connection</button>
        </div>
      ) : (
        <div className="hpc-connection-grid">
          {data.profiles.map((profile) => (
            <article className={`hpc-connection-card ${profile.selected ? "selected" : ""}`} key={profile.id}>
              <div className="hpc-connection-card-top">
                <div className="hpc-connection-icon"><Server size={19} /></div>
                <div className={`connection-status ${profile.selected ? "status-selected" : ""}`}>
                  <span />{profile.selected ? "Selected profile" : "Saved profile"}
                </div>
              </div>
              <h2>{profile.name}</h2>
              <p className="hpc-connection-host">{profile.username}@{profile.host}:{profile.port}</p>
              <div className="hpc-connection-details">
                <div><span>Remote directory</span><strong>{profile.remoteRoot}</strong></div>
                <div><span>Private key</span><strong>{profile.privateKeyFile}</strong></div>
                <div><span>Access lease</span><strong>{profile.leaseMinutes} minutes</strong></div>
              </div>
              {!profile.filesAvailable && <div className="connection-file-warning">One or more configured SSH files are missing from the mounted directory.</div>}
              <div className="hpc-connection-actions">
                <button
                  className={connectedProfileId === profile.id ? "secondary-button" : "primary-button"}
                  disabled={busy || !profile.filesAvailable || Boolean(connectedProfileId)}
                  onClick={() => void connectProfile(profile)}
                >
                  {connectedProfileId === profile.id ? <><Check size={13} /> Connected</> : "Connect"}
                </button>
                <button className="icon-button" title="Duplicate profile" disabled={busy} onClick={() => duplicateProfile(profile)}><Copy size={14} /></button>
                <button className="icon-button" title="Edit profile" disabled={busy} onClick={() => openEdit(profile)}><PencilIcon /></button>
                <button className="icon-button danger-hover" title="Delete profile" disabled={busy} onClick={() => void deleteProfile(profile)}><Trash2 size={14} /></button>
              </div>
            </article>
          ))}
        </div>
      )}

      {showEditor && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setShowEditor(false);
            }
          }}
        >
          <form
            className="modal-card modal-wide hpc-profile-editor"
            onSubmit={(event) => void save(event)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="hpc-profile-editor-title"
            aria-describedby="hpc-profile-editor-description"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !busy) {
                event.preventDefault();
                setShowEditor(false);
              }
            }}
          >
            <div className="modal-header">
              <div>
                <div className="eyebrow">SSH PROFILE</div>
                <h2 id="hpc-profile-editor-title">
                  {editingId ? "Edit HPC connection" : "Add HPC connection"}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setShowEditor(false)}
                disabled={busy}
                aria-label="Close dialog"
              >
                <X size={17} />
              </button>
            </div>

            <p className="modal-intro" id="hpc-profile-editor-description">
              Configure the destination and choose key files from the read-only SSH directory mounted when SPI starts.
            </p>

            {error && (
              <div className="connection-message connection-message-error" role="alert">
                {error}
              </div>
            )}

            <div className="hpc-profile-form-grid">
              <div className="form-field">
                <label htmlFor="hpc-profile-name">Connection name</label>
                <input
                  id="hpc-profile-name"
                  autoFocus
                  required
                  maxLength={80}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder="University HPC"
                />
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-host">Hostname or IP address</label>
                <input
                  id="hpc-profile-host"
                  required
                  value={draft.host}
                  onChange={(event) => setDraft({ ...draft, host: event.target.value })}
                  placeholder="login.cluster.university.edu"
                />
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-port">SSH port</label>
                <input
                  id="hpc-profile-port"
                  required
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.port}
                  onChange={(event) => setDraft({ ...draft, port: event.target.value })}
                />
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-username">HPC username</label>
                <input
                  id="hpc-profile-username"
                  required
                  value={draft.username}
                  onChange={(event) => setDraft({ ...draft, username: event.target.value })}
                  placeholder="your_cluster_username"
                />
              </div>

              <div className="form-field form-field-full">
                <label htmlFor="hpc-profile-remote-root">Remote SPI working directory</label>
                <input
                  id="hpc-profile-remote-root"
                  required
                  value={draft.remoteRoot}
                  onChange={(event) => setDraft({ ...draft, remoteRoot: event.target.value })}
                  placeholder="/home/username/spi"
                />
                <small>Must be an absolute directory on the remote HPC system.</small>
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-private-key">Private key path (relative to mounted SSH directory)</label>
                <input
                  id="hpc-profile-private-key"
                  required
                  value={draft.privateKeyFile}
                  onChange={(event) => setDraft({ ...draft, privateKeyFile: event.target.value })}
                  placeholder="spi_hpc"
                />
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-public-key">Public key path (relative to mounted SSH directory)</label>
                <input
                  id="hpc-profile-public-key"
                  required
                  value={draft.publicKeyFile}
                  onChange={(event) => setDraft({ ...draft, publicKeyFile: event.target.value })}
                  placeholder="spi_hpc.pub"
                />
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-known-hosts">Known-hosts path (relative to mounted SSH directory)</label>
                <input
                  id="hpc-profile-known-hosts"
                  required
                  value={draft.knownHostsFile}
                  onChange={(event) => setDraft({ ...draft, knownHostsFile: event.target.value })}
                  placeholder="known_hosts"
                />
              </div>

              <div className="form-field">
                <label htmlFor="hpc-profile-lease">Access lease (minutes)</label>
                <input
                  id="hpc-profile-lease"
                  required
                  type="number"
                  min={1}
                  max={data?.maxLeaseMinutes ?? 240}
                  value={draft.leaseMinutes}
                  onChange={(event) => setDraft({ ...draft, leaseMinutes: event.target.value })}
                />
                <small>Maximum allowed by SPI: {data?.maxLeaseMinutes ?? 240} minutes.</small>
              </div>
            </div>

            <div className="hpc-profile-path-hint">
              Paths are relative to <code>/run/spi-ssh</code>. Example: <code>spi_hpc</code>, <code>spi_hpc.pub</code> and <code>known_hosts</code>. Absolute paths and <code>..</code> are not accepted.
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setShowEditor(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button type="submit" className="primary-button" disabled={busy}>
                {busy ? "Saving…" : editingId ? "Save changes" : "Save connection"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function PencilIcon() {
  return <span aria-hidden="true" className="hpc-pencil-glyph">✎</span>;
}
