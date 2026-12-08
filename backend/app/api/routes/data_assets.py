from fastapi import APIRouter, HTTPException

from app.services.hpc.profiles import HPCProfileError, get_selected_profile
from app.services.hpc.storage import HPCStorageError, list_hpc_segy_files

router = APIRouter()


@router.get("/files")
def list_hpc_data_files():
    try:
        files = list_hpc_segy_files()
    except HPCStorageError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        directory = get_selected_profile().data_dir
    except HPCProfileError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return {
        "directory": str(directory),
        "files": [
            {
                "fileName": item.file_name,
                "relativePath": item.relative_path,
                "sizeBytes": item.size_bytes,
            }
            for item in files
        ],
    }
