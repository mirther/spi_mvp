import { useEffect, useState } from "react";
import { Database, FileInput, HardDrive } from "lucide-react";
import type { HPCDataFile } from "../../shared/types";
import { apiRequest } from "../../shared/api/client";

function DataAssetsPage() {
  const [files, setFiles] = useState<HPCDataFile[]>([]);
  const [directory, setDirectory] = useState("storage/data/");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadFiles = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ directory: string; files: HPCDataFile[] }>("/api/data-assets/files");
      setDirectory(result.directory);
      setFiles(result.files);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load HPC data files.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ directory: string; files: HPCDataFile[] }>("/api/data-assets/files")
      .then((result) => {
        if (!cancelled) {
          setDirectory(result.directory);
          setFiles(result.files);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load HPC data files.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  };

  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">INPUT DATA</div><h1>Data Assets</h1><p className="page-description">SEG-Y files currently available in the fixed HPC storage directory.</p></div>
        <button className="secondary-button" onClick={() => void loadFiles()} disabled={loading}><Database size={15} />Refresh files</button>
      </div>
      <div className="data-assets-location"><HardDrive size={15} /><span>Fixed HPC directory</span><code>{directory}</code></div>
      {loading ? (
        <div className="placeholder-panel"><div className="empty-icon"><Database size={25} /></div><h2>Reading HPC storage</h2><p>Listing SEG-Y files in the fixed data directory.</p></div>
      ) : error ? (
        <div className="placeholder-panel"><div className="empty-icon"><Database size={25} /></div><h2>Could not read HPC storage</h2><p>{error}</p><button className="secondary-button" onClick={() => void loadFiles()}>Try again</button></div>
      ) : files.length === 0 ? (
        <div className="placeholder-panel"><div className="empty-icon"><Database size={25} /></div><h2>No SEG-Y files found</h2><p>Place .sgy or .segy files directly in the fixed storage/data directory on the HPC, then refresh.</p></div>
      ) : (
        <div className="data-assets-list">
          <div className="data-assets-list-heading"><span>FILE</span><span>SIZE</span></div>
          {files.map((file) => (
            <div className="data-asset-row" key={file.relativePath}>
              <div className="data-asset-name"><div className="config-icon"><FileInput size={17} /></div><div><strong>{file.fileName}</strong><small>{file.relativePath}</small></div></div>
              <span className="data-asset-size">{formatSize(file.sizeBytes)}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default DataAssetsPage;
