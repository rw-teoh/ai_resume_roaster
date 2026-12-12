import { useRef, useState } from "react";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = /\.(pdf|docx)$/i;

function validateFile(file) {
  if (!ACCEPTED_EXTENSIONS.test(file.name)) {
    return "Choose a PDF or DOCX file.";
  }
  if (file.size > MAX_FILE_SIZE) {
    return "This file is larger than 10 MB. Choose a smaller file.";
  }
  if (file.size === 0) {
    return "This file is empty. Choose a different resume.";
  }
  return "";
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DropZone({ file, onFileChange }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  function chooseFile(nextFile) {
    setError("");
    if (!nextFile) return;
    const validationError = validateFile(nextFile);
    if (validationError) {
      onFileChange(null);
      setError(validationError);
      return;
    }
    onFileChange(nextFile);
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files?.[0] ?? null);
  }

  return (
    <div
      className={`drop-zone${dragging ? " is-dragging" : ""}${file ? " has-file" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <span className="drop-title">{file ? "Resume on the desk" : "Drop your resume here"}</span>
      <span className="drop-description">PDF or DOCX, up to 10 MB</span>
      <input
        ref={inputRef}
        className="visually-hidden"
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        aria-label="Choose a PDF or DOCX resume"
        onChange={(event) => {
          chooseFile(event.target.files?.[0] ?? null);
          event.target.value = "";
        }}
      />
      <button type="button" className="browse-button" onClick={() => inputRef.current?.click()}>
        Browse files
      </button>
      {file && (
        <div className="selected-file">
          <span className="selected-file-name">{file.name}, {formatBytes(file.size)}</span>
          <button
            type="button"
            className="remove-file"
            onClick={() => {
              onFileChange(null);
              setError("");
            }}
          >
            Remove file
          </button>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="microcopy">Local file; the original is never stored.</p>
    </div>
  );
}
