import { useEffect, useState } from "react";
import { Check, Terminal } from "lucide-react";
import type { HPCDataFile, ModuleDefinition } from "../../shared/types";
import { apiRequest } from "../../shared/api/client";
import Modal from "../../shared/components/Modal";

function ModuleParameterModal({
  module,
  initialParameters,
  onClose,
  onSave,
}: {
  module: ModuleDefinition;
  initialParameters: Record<string, string>;
  onClose: () => void;
  onSave: (parameters: Record<string, string>) => void;
}) {
  const [parameters, setParameters] = useState<Record<string, string>>(initialParameters);
  const [error, setError] = useState("");
  const [availableFiles, setAvailableFiles] = useState<HPCDataFile[]>([]);
  const hasDataAssetParameter = module.parameters.some((parameter) => parameter.type === "data_asset");
  const normalizedModuleId = module.id.toLowerCase().replace(/[_-]/g, "");
  const isSegyOut = normalizedModuleId === "segyout";
  const shouldLoadStorageFiles = hasDataAssetParameter || isSegyOut;
  const [filesLoading, setFilesLoading] = useState(shouldLoadStorageFiles);
  const [fileLoadError, setFileLoadError] = useState("");

  useEffect(() => {
    if (!shouldLoadStorageFiles) return;
    let cancelled = false;
    apiRequest<{ directory: string; files: HPCDataFile[] }>("/api/data-assets/files")
      .then((result) => {
        if (!cancelled) {
          setAvailableFiles(result.files);
          setFileLoadError("");
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setFileLoadError(loadError instanceof Error ? loadError.message : "Could not load HPC files.");
        }
      })
      .finally(() => {
        if (!cancelled) setFilesLoading(false);
      });
    return () => { cancelled = true; };
  }, [shouldLoadStorageFiles, module.id]);

  const pseudocode = `${module.name}(\n${module.parameters.map((parameter) => `    ${parameter.name} = ${parameters[parameter.name]?.trim() ? JSON.stringify(parameters[parameter.name]) : "<" + parameter.type + ">"}`).join(",\n")}\n)`;

  const setParameter = (name: string, value: string) => {
    setParameters((current) => ({ ...current, [name]: value }));
    setError("");
  };

  const displayOutputFilename = (storedValue: string) => storedValue.replace(/^storage\/data\//, "");

  const save = () => {
    const missing = module.parameters.find((parameter) => parameter.required && !parameters[parameter.name]?.trim());
    if (missing) {
      setError(`Please provide ${missing.label.toLowerCase()}.`);
      return;
    }

    if (isSegyOut) {
      const outputParameter = module.parameters.find((parameter) => parameter.name === "path");
      const storedValue = outputParameter ? parameters[outputParameter.name] ?? "" : "";
      const filename = displayOutputFilename(storedValue).trim();
      if (!filename || filename === "." || filename === ".." || /[\\/]/.test(filename)) {
        setError("Enter a filename only. Directory paths are not allowed.");
        return;
      }
      if (!/\.(sgy|segy)$/i.test(filename)) {
        setError("The output filename must end in .sgy or .segy.");
        return;
      }
      if (outputParameter) {
        setParameters((current) => ({ ...current, [outputParameter.name]: `storage/data/${filename}` }));
        onSave({ ...parameters, [outputParameter.name]: `storage/data/${filename}` });
        return;
      }
    }

    onSave(parameters);
  };

  return (
    <Modal title={`Configure ${module.name}`} eyebrow="MODULE PARAMETERS" onClose={onClose} wide>
      <p className="modal-intro">Set the parameters for this module. SEG-Y input and output are restricted to the SPI data directory.</p>
      <div className="parameter-layout">
        <div className="parameter-form">
          {module.parameters.map((parameter) => {
            const isDataAsset = parameter.type === "data_asset";
            const isOutputFilename = isSegyOut && parameter.name === "path";
            const currentValue = parameters[parameter.name] ?? "";
            const visibleOutputName = displayOutputFilename(currentValue);
            return (
              <div className="form-field" key={parameter.name}>
                <label htmlFor={`parameter-${parameter.name}`}>
                  {isOutputFilename ? "Output SEG-Y filename" : parameter.label}
                  {parameter.required && <span className="required"> *</span>}
                </label>
                {isDataAsset ? (
                  <>
                    <select
                      id={`parameter-${parameter.name}`}
                      value={currentValue}
                      onChange={(event) => setParameter(parameter.name, event.target.value)}
                      disabled={filesLoading}
                    >
                      <option value="">{filesLoading ? "Loading files from HPC..." : "Select a SEG-Y file"}</option>
                      {currentValue && !availableFiles.some((file) => file.relativePath === currentValue) && (
                        <option value={currentValue}>{currentValue.replace(/^storage\/data\//, "")} (not currently listed)</option>
                      )}
                      {availableFiles.map((file) => (
                        <option key={file.relativePath} value={file.relativePath}>{file.fileName}</option>
                      ))}
                    </select>
                    {fileLoadError && <small className="form-error">{fileLoadError}</small>}
                    {!fileLoadError && <small>Choose a file from the fixed HPC directory: storage/data/</small>}
                  </>
                ) : isOutputFilename ? (
                  <>
                    <input
                      id={`parameter-${parameter.name}`}
                      value={visibleOutputName}
                      onChange={(event) => setParameter(parameter.name, event.target.value ? `storage/data/${event.target.value}` : "")}
                      placeholder="processed_output.sgy"
                      autoComplete="off"
                    />
                    {fileLoadError && <small className="form-error">Could not check existing filenames: {fileLoadError}</small>}
                    {!fileLoadError && availableFiles.some((file) => file.fileName.toLowerCase() === visibleOutputName.toLowerCase()) && (
                      <small>This file already exists. It will be replaced only after the new SEG-Y has been written and verified successfully.</small>
                    )}
                    {!fileLoadError && !availableFiles.some((file) => file.fileName.toLowerCase() === visibleOutputName.toLowerCase()) && (
                      <small>SPI writes this filename inside storage/data/. Existing output files may be replaced after successful verification.</small>
                    )}
                  </>
                ) : (
                  <input
                    id={`parameter-${parameter.name}`}
                    value={currentValue}
                    onChange={(event) => setParameter(parameter.name, event.target.value)}
                    placeholder={parameter.type === "data_asset" ? "Select a SEG-Y file" : "Enter a value"}
                  />
                )}
                {!isDataAsset && !isOutputFilename && <small>{parameter.description}</small>}
              </div>
            );
          })}
          {error && <div className="form-error">{error}</div>}
        </div>
        <div className="pseudocode-panel">
          <div className="code-panel-heading"><Terminal size={14} />CONFIGURATION PREVIEW</div>
          <pre><code>{pseudocode}</code></pre>
          <div className="code-panel-note">Preview only · Paths are constrained to the fixed SPI storage directory.</div>
        </div>
      </div>
      <div className="modal-actions">
        <button className="secondary-button" onClick={onClose}>Cancel</button>
        <button className="primary-button" onClick={save}><Check size={15} />Save parameters</button>
      </div>
    </Modal>
  );
}

export default ModuleParameterModal;
